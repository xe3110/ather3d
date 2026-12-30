// The filters of drawings, without a browser. Loaded on demand; imports nothing.
import type { Layer } from './svg-paint.ts';
import type { Xml } from './xml.ts';

type Box = readonly [x: number, y: number, w: number, h: number];
type Attrs = Readonly<Record<string, string>>;
/** What a filter works in. */
interface Place {
	/** From the thing's own space to the layer. */
	readonly to: readonly number[];
	/** Where the thing is, and where the filter works. */
	readonly on: Box;
	readonly region: Box;
	/** Whether its sizes are shares of the thing's. */
	readonly shares: boolean;
	long(value: string | undefined, or?: number, whole?: number): number;
	numbers(text: string | undefined): number[];
	color(text: string): number[] | undefined;
	warn(message: string): void;
	/** Clears what is outside a box. */
	within(box: Box, layer: Layer): void;
	back(x: number, y: number): readonly [number, number];
	/** A picture, or a part of the drawing, in a box. */
	image(attrs: Attrs, box: Box): Promise<Layer>;
}

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), toScreen = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055), cut = (x: number): number => Math.max(0, Math.min(1, x));
const blank = ({ w, h }: Layer): Layer => ({ w, h, data: new Float32Array(w * h * 4) });
/** Changes each spot's color, which `how` gets as if it hid all behind it. */
const recolor = (from: Layer, how: (c: number[]) => readonly number[]): Layer => {
	const out = blank(from), { data } = from;
	for (let i = 0; i < data.length; i += 4) { const a = data[i + 3]!, c = how([a ? data[i]! / a : 0, a ? data[i + 1]! / a : 0, a ? data[i + 2]! / a : 0, a]), b = cut(c[3]!); for (let k = 0; k < 3; k++) out.data[i + k] = cut(c[k]!) * b; out.data[i + 3] = b; }
	return out;
};
/** A color from the two at each spot, with how much of each there is in it. */
const join = (a: Layer, b: Layer, how: (x: number, y: number, ax: number, ay: number) => number): Layer => { const out = blank(a); for (let i = 0; i < out.data.length; i += 4) { const [ax, ay] = [a.data[i + 3]!, b.data[i + 3]!], top = (out.data[i + 3] = cut(how(ax, ay, ax, ay))); for (let k = i; k < i + 3; k++) out.data[k] = Math.max(0, Math.min(top, how(a.data[k]!, b.data[k]!, ax, ay))); } return out; };
const over = (a: Layer, b: Layer): Layer => join(a, b, (x, y, ax) => x + y * (1 - ax));

/** Along rows, or down columns: each spot becomes the sum of those around it, by weight. */
const spread = (from: Layer, weights: readonly number[], down: boolean, first = -(weights.length >> 1)): Layer => {
	const out = blank(from), { w, h, data } = from, n = down ? h : w, lines = down ? w : h, step = (down ? w : 1) * 4, even = weights.every((x) => x === weights[0]);
	for (let l = 0; l < lines; l++) for (let c = 0; c < 4; c++) {
		const o = l * (down ? 1 : w) * 4 + c;
		let sum = 0;
		for (let i = 0; i < n; i++) {
			// The same everywhere: what comes in, less what goes out.
			if (even) { if (!i) for (let k = 0; k < weights.length; k++) { const j = first + k; if (j >= 0 && j < n) sum += data[o + j * step]!; } else { const go = i - 1 + first, come = i + first + weights.length - 1; if (go >= 0 && go < n) sum -= data[o + go * step]!; if (come >= 0 && come < n) sum += data[o + come * step]!; } out.data[o + i * step] = Math.max(0, sum * weights[0]!); continue; }
			sum = 0;
			for (let k = 0; k < weights.length; k++) { const j = i + first + k; if (j >= 0 && j < n) sum += data[o + j * step]! * weights[k]!; }
			out.data[o + i * step] = sum;
		}
	}
	return out;
};
const blur = (from: Layer, x: number, y: number): Layer => {
	for (const [s, down] of [[x, false], [y, true]] as const) {
		if (!(s > 0.05)) continue;
		if (s < 2) { const r = Math.ceil(s * 3), all = Array.from({ length: r * 2 + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * s * s))), sum = all.reduce((a, b) => a + b, 0); from = spread(from, all.map((v) => v / sum), down); continue; }
		// Three even ones come close to the bell curve, whatever its size.
		const d = Math.floor((s * 3 * Math.sqrt(2 * Math.PI)) / 4 + 0.5), flat = (n: number): number[] => new Array<number>(n).fill(1 / n), half = d >> 1;
		from = d % 2 ? spread(spread(spread(from, flat(d), down), flat(d), down), flat(d), down) : spread(spread(spread(from, flat(d), down, -half), flat(d), down, 1 - half), flat(d + 1), down);
	}
	return from;
};
const BLENDS: Readonly<Record<string, (b: number, s: number) => number>> = { multiply: (b, s) => b * s, screen: (b, s) => b + s - b * s, darken: Math.min, lighten: Math.max, difference: (b, s) => Math.abs(b - s), exclusion: (b, s) => b + s - 2 * b * s, 'color-dodge': (b, s) => (!b ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s))), 'color-burn': (b, s) => (b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s)), 'hard-light': (b, s) => (s <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s)), overlay: (b, s) => (b <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s)), 'soft-light': (b, s) => (s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * ((b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b)) - b)) };

/** Noise as the standard has it, number for number. */
const noise = (seed: number): ((channel: number, x: number, y: number) => number) => {
	const grid: number[] = [], ways: [number, number][][] = [], next = (): number => { seed = 16807 * (seed % 127773) - 2836 * Math.floor(seed / 127773); return (seed = seed <= 0 ? seed + 2147483647 : seed); };
	seed = seed <= 0 ? -(seed % 2147483646) + 1 : Math.min(seed, 2147483646);
	for (let c = 0; c < 4; c++) ways.push(Array.from({ length: 256 }, () => { const [a, b] = [((next() % 512) - 256) / 256, ((next() % 512) - 256) / 256] as [number, number], l = Math.hypot(a, b); return [a / l, b / l]; }));
	for (let i = 0; i < 256; i++) grid[i] = i;
	for (let i = 255; i > 0; i--) { const j = next() % 256; [grid[i], grid[j]] = [grid[j]!, grid[i]!]; }
	return (c, x, y) => {
		const i = Math.floor(x), j = Math.floor(y), s = x - i, t = y - j, ease = (v: number): number => v * v * (3 - 2 * v), at = (a: number, b: number): number => { const [u, v] = ways[c]![grid[(grid[(i + a) & 255]! + j + b) & 255]!]!; return (s - a) * u + (t - b) * v; }, mix = (a: number, b: number, k: number): number => a + (b - a) * k;
		return mix(mix(at(0, 0), at(1, 0), ease(s)), mix(at(0, 1), at(1, 1), ease(s)), ease(t));
	};
};

/** @internal A layer with a filter's steps done to it. */
export async function applyFilter(source: Layer, filter: Xml, { to, on, region, shares, long, numbers, color, warn, within, back, image }: Place): Promise<Layer> {
	const { w, h } = source, wide = Math.hypot(to[0]!, to[1]!), high = Math.hypot(to[2]!, to[3]!), size = (n: number, k: 0 | 1): number => (shares ? n * on[2 + k]! : n), done = new Map<string, { layer: Layer; plain: boolean; box: Box }>(), styleOf = (x: Xml, key: string): string | undefined => new RegExp(`(?:^|;)\\s*${key}\\s*:\\s*([^;]+)`).exec(x.attrs['style'] ?? '')?.[1] ?? x.attrs[key];
	const boxOf = (a: Attrs): Box => ['x', 'y', 'width', 'height'].map((key, i) => { const v = a[key]; return v === undefined ? region[i]! : shares ? (i < 2 ? on[i]! : 0) + long(v, 0, 1) * on[2 + (i % 2)]! : long(v); }) as unknown as Box;
	const tables = [toScreen, toLinear].map((f) => Float32Array.from({ length: 4097 }, (_, i) => f(i / 4095)));
	/** Colors as light adds up, or as the screen has them. */
	const as = (from: Layer, now: boolean, plain: boolean): Layer => (now === plain ? from : (() => { const out = blank(from), { data } = from, table = tables[+plain]!; for (let i = 0; i < data.length; i += 4) { const a = (out.data[i + 3] = data[i + 3]!); if (a > 0) for (let k = i; k < i + 3; k++) { const c = Math.min(1, data[k]! / a) * 4095, n = Math.floor(c), v = table[n]!; out.data[k] = (v + (table[n + 1]! - v) * (c - n)) * a; } } return out; })());
	interface Made { readonly layer: Layer; readonly plain: boolean; readonly box: Box }
	const start: Made = { layer: { w, h, data: source.data.slice() }, plain: false, box: region };
	within(region, start.layer);
	let last = start;
	for (const x of filter.children) {
		const a: Attrs = x.attrs, kind = x.tag, plain = (styleOf(x, 'color-interpolation-filters') ?? styleOf(filter, 'color-interpolation-filters')) !== 'sRGB', num = (key: string, or = 0): number => (a[key] === undefined ? or : parseFloat(a[key]!) || 0);
		if (!/^fe/.test(kind)) continue;
		const named = (name: string | undefined): Made => (name === 'SourceGraphic' ? start : name === 'SourceAlpha' ? { ...start, plain, layer: recolor(start.layer, (c) => [0, 0, 0, c[3]!]) } : (name && done.get(name)) || (name && /^(Background|Fill|Stroke)/.test(name) ? { ...start, plain, layer: blank(source) } : last)), input = (key = 'in'): Layer => { const { layer, plain: now } = named(a[key]); return as(layer, now, plain); };
		const flood = (): Layer => { const c = color(styleOf(x, 'flood-color') ?? 'black') ?? [0, 0, 0, 1], much = c[3]! * +(styleOf(x, 'flood-opacity') ?? 1), out = blank(source), own = [...c.slice(0, 3).map((v) => (plain ? v : toScreen(v)) * much), much]; for (let i = 0; i < out.data.length; i++) out.data[i] = own[i % 4]!; return out; };
		const moved = (from: Layer, dx: number, dy: number): Layer => {
			const [u, v] = [size(dx, 0), size(dy, 1)], px = Math.round(to[0]! * u + to[2]! * v), py = Math.round(to[1]! * u + to[3]! * v), out = blank(from), l = Math.max(0, px), n = Math.min(w, w + px) - l;
			if (n > 0) for (let y = Math.max(0, py); y < Math.min(h, h + py); y++) { const o = ((y - py) * w + l - px) * 4; out.data.set(from.data.subarray(o, o + n * 4), (y * w + l) * 4); }
			return out;
		};
		const bell = (from: Layer, or: number): Layer => { const [s = or, t = s] = numbers(a['stdDeviation']); return blur(from, size(s, 0) * wide, size(t, 1) * high); }, letter = (key: string): number => Math.max(0, 'RGBA'.indexOf(a[key] ?? 'A'));
		let out: Layer | undefined;
		if (kind === 'feGaussianBlur') out = bell(input(), 0);
		else if (kind === 'feOffset') out = moved(input(), num('dx'), num('dy'));
		else if (kind === 'feFlood') out = flood();
		else if (kind === 'feDropShadow') { const from = input(); out = over(from, join(flood(), moved(bell(from, 2), num('dx', 2), num('dy', 2)), (x, _, __, ay) => x * ay)); }
		else if (kind === 'feMerge') out = x.children.reduce<Layer>((sum, m) => { const { layer, plain: now } = named(m.attrs['in']); return over(as(layer, now, plain), sum); }, blank(source));
		else if (kind === 'feBlend') { const blend = BLENDS[styleOf(x, 'mode') ?? '']; out = blend ? join(input(), input('in2'), (x, y, ax, ay) => x * (1 - ay) + y * (1 - ax) + ax * ay * (ax && ay ? (x === ax && y === ay ? 1 : blend(y / ay, x / ax)) : 0)) : over(input(), input('in2')); if (blend) { const [p, q] = [input().data, input('in2').data]; for (let i = 3; i < p.length; i += 4) out.data[i] = p[i]! + q[i]! * (1 - p[i]!); } }
		else if (kind === 'feComposite') { const how = a['operator'], [k1, k2, k3, k4] = ['k1', 'k2', 'k3', 'k4'].map((k) => num(k)) as [number, number, number, number]; out = join(input(), input('in2'), how === 'in' ? (x, _, __, ay) => x * ay : how === 'out' ? (x, _, __, ay) => x * (1 - ay) : how === 'atop' ? (x, y, ax, ay) => x * ay + y * (1 - ax) : how === 'xor' ? (x, y, ax, ay) => x * (1 - ay) + y * (1 - ax) : how === 'lighter' ? (x, y) => x + y : how === 'arithmetic' ? (x, y) => k1 * x * y + k2 * x + k3 * y + k4 : (x, y, ax) => x + y * (1 - ax)); }
		else if (kind === 'feColorMatrix') {
			const how = a['type'], v = numbers(a['values']), s = how === 'saturate' ? v[0] ?? 1 : 1, t = ((how === 'hueRotate' ? v[0] ?? 0 : 0) * Math.PI) / 180, [c, d] = [Math.cos(t), Math.sin(t)], L = [0.213, 0.715, 0.072], turn = [[-0.213, -0.715, 0.928], [0.143, 0.14, -0.283], [-0.787, 0.715, 0.072]];
			const m = how === 'saturate' || how === 'hueRotate' ? [0, 1, 2].flatMap((r) => [...[0, 1, 2].map((k) => { const one = +(r === k); return how === 'saturate' ? L[k]! + (one - L[k]!) * s : L[k]! + (one - L[k]!) * c + turn[r]![k]! * d; }), 0, 0]).concat(0, 0, 0, 1, 0) : how === 'luminanceToAlpha' ? [...new Array<number>(15).fill(0), 0.2125, 0.7154, 0.0721, 0, 0] : v.length === 20 ? v : [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];
			out = recolor(input(), (c) => [0, 5, 10, 15].map((r) => m[r]! * c[0]! + m[r + 1]! * c[1]! + m[r + 2]! * c[2]! + m[r + 3]! * c[3]! + m[r + 4]!));
		} else if (kind === 'feComponentTransfer') {
			const ways = [...'RGBA'].map((c) => { const f = x.children.findLast((k) => k.tag === `feFunc${c}`)?.attrs ?? {}, v = numbers(f['tableValues']), n = v.length, how = f['type'], of = (key: string, or: number): number => +(f[key] ?? or), [s, i, g, e, o] = [of('slope', 1), of('intercept', 0), of('amplitude', 1), of('exponent', 1), of('offset', 0)]; return (c: number): number => { if (how === 'linear') return c * s + i; if (how === 'gamma') return g * c ** e + o; if (how === 'discrete' && n) return v[Math.min(n - 1, Math.floor(c * n))]!; if (how === 'table' && n) { const k = Math.min(n - 1, Math.floor(c * (n - 1))), b = v[k + 1] ?? v[k]!; return v[k]! + (c * (n - 1) - k) * (b - v[k]!); } return c; }; });
			out = recolor(input(), (c) => c.map((v, k) => ways[k]!(v)));
		} else if (kind === 'feMorphology') {
			const [p = 0, q = p] = numbers(a['radius']), rx = Math.round(size(p, 0) * wide), ry = Math.round(size(q, 1) * high), best = a['operator'] === 'dilate' ? Math.max : Math.min;
			out = rx > 0 || ry > 0 ? input() : blank(source);
			for (const [r, down] of [[rx, false], [ry, true]] as const) { const { data } = out, made: Layer = blank(source), step = (down ? w : 1) * 4, n = down ? h : w; for (let i = 0; i < data.length; i++) { const at = down ? Math.floor(i / 4 / w) : (i >> 2) % w; let v = data[i]!; for (let k = -r; k <= r; k++) v = best(v, at + k < 0 || at + k >= n ? 0 : data[i + k * step]!); made.data[i] = v; } out = made; }
		} else if (kind === 'feTurbulence') {
			const [fx = 0, fy = fx] = numbers(a['baseFrequency']), many = Math.min(10, num('numOctaves', 1)), smooth = a['type'] === 'fractalNoise', at = noise(Math.trunc(num('seed')));
			out = blank(source);
			for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) { const [u, v] = back(x + 0.5, y + 0.5), c = [0, 1, 2, 3].map((k) => { let sum = 0; for (let n = 0, f = 1; n < many; n++, f *= 2) { const s = at(k, u * fx * f, v * fy * f) / f; sum += smooth ? s : Math.abs(s); } return cut(smooth ? (sum + 1) / 2 : sum); }); for (let k = 0; k < 4; k++) out.data[o + k] = k < 3 ? c[k]! * c[3]! : c[3]!; }
		} else if (kind === 'feDisplacementMap') {
			const from = input(), { data: map } = input('in2'), much = num('scale'), [i, j] = [letter('xChannelSelector'), letter('yChannelSelector')], [sx, sy] = [size(much, 0) * wide, size(much, 1) * high];
			out = blank(source);
			for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) { const a = map[o + 3]!, v = (k: number): number => (k === 3 ? a : a ? map[o + k]! / a : 0) - 0.5, p = Math.round(x + sx * v(i)), q = Math.round(y + sy * v(j)); if (p >= 0 && q >= 0 && p < w && q < h) out.data.set(from.data.subarray((q * w + p) * 4, (q * w + p) * 4 + 4), o); }
		} else if (kind === 'feConvolveMatrix') {
			const [n = 3, m = n] = numbers(a['order']), all = numbers(a['kernelMatrix']), by = num('divisor') || all.reduce((s, v) => s + v, 0) || 1, bias = num('bias'), [cx, cy] = [num('targetX', n >> 1), num('targetY', m >> 1)], keep = a['preserveAlpha'] === 'true', how = a['edgeMode'] ?? 'duplicate', from = input(), end = (i: number, n: number): number => (how === 'wrap' ? ((i % n) + n) % n : how === 'none' ? (i < 0 || i >= n ? -1 : i) : Math.max(0, Math.min(n - 1, i)));
			if (all.length === n * m) { out = blank(source); for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) { const sum = [0, 0, 0, 0]; all.forEach((k, i) => { const p = end(x + Math.round((n - 1 - (i % n) - cx) * wide), w), q = end(y + Math.round((m - 1 - Math.floor(i / n) - cy) * high), h); if (k && p >= 0 && q >= 0) for (let c = 0; c < 4; c++) { const at = (q * w + p) * 4, alpha = from.data[at + 3]!; sum[c]! += k * (keep && c < 3 ? (alpha ? from.data[at + c]! / alpha : 0) : from.data[at + c]!); } }); const alpha = keep ? from.data[o + 3]! : cut(sum[3]! / by + bias); for (let c = 0; c < 3; c++) out.data[o + c] = keep ? cut(sum[c]! / by + bias) * alpha : Math.max(0, Math.min(alpha, sum[c]! / by + bias * alpha)); out.data[o + 3] = alpha; } }
		} else if (/Lighting$/.test(kind)) {
			const lamp = x.children.find((k) => /Light$/.test(k.tag)), shiny = kind === 'feSpecularLighting', deep = num('surfaceScale', 1), much = num(shiny ? 'specularConstant' : 'diffuseConstant', 1), sharp = num('specularExponent', 1), { data } = input(), tint = (color(styleOf(x, 'lighting-color') ?? 'white') ?? [1, 1, 1]).slice(0, 3).map((c) => (plain ? c : toScreen(c))), of = (key: string, or = 0): number => +(lamp?.attrs[key] ?? or), unit = (v: number[]): number[] => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l); }, dot = (a: number[], b: number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
			const [az, el] = [(of('azimuth') * Math.PI) / 180, (of('elevation') * Math.PI) / 180], far = lamp?.tag === 'feDistantLight' ? [Math.cos(az) * Math.cos(el), Math.sin(az) * Math.cos(el), Math.sin(el)] : undefined, from = [of('x'), of('y'), of('z')], aim = unit([of('pointsAtX') - from[0]!, of('pointsAtY') - from[1]!, of('pointsAtZ') - from[2]!]), edge = lamp?.attrs['limitingConeAngle'];
			out = blank(source);
			const tall = (x: number, y: number): number => data[(Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))) * 4 + 3]!;
			for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
				const nx = (tall(x + 1, y - 1) + 2 * tall(x + 1, y) + tall(x + 1, y + 1) - tall(x - 1, y - 1) - 2 * tall(x - 1, y) - tall(x - 1, y + 1)) / 4, ny = (tall(x - 1, y + 1) + 2 * tall(x, y + 1) + tall(x + 1, y + 1) - tall(x - 1, y - 1) - 2 * tall(x, y - 1) - tall(x + 1, y - 1)) / 4, normal = unit([-deep * nx * wide, -deep * ny * high, 1]);
				let light = far, bright = 1;
				if (!light) { const [u, v] = back(x + 0.5, y + 0.5); light = unit([from[0]! - u, from[1]! - v, from[2]! - deep * tall(x, y)]); if (lamp?.tag === 'feSpotLight') { const c = -dot(light, aim); bright = c <= 0 || (edge !== undefined && c < Math.cos((+edge * Math.PI) / 180)) ? 0 : c ** of('specularExponent', 1); } }
				const k = much * bright * (shiny ? Math.max(0, dot(normal, unit([light[0]!, light[1]!, light[2]! + 1]))) ** sharp : Math.max(0, dot(normal, light)));
				for (let c = 0; c < 3; c++) out.data[o + c] = cut(k * tint[c]!);
				out.data[o + 3] = shiny ? Math.max(out.data[o]!, out.data[o + 1]!, out.data[o + 2]!) : 1;
			}
		} else if (kind === 'feTile') {
			const { layer, plain: now, box } = named(a['in']), { data } = as(layer, now, plain), at = (x: number, y: number): [number, number] => [to[0]! * x + to[2]! * y + to[4]!, to[1]! * x + to[3]! * y + to[5]!], [p, q] = [at(box[0], box[1]), at(box[0] + box[2], box[1] + box[3])], [l, t, tw, th] = [Math.round(p[0]), Math.round(p[1]), Math.max(1, Math.round(q[0] - p[0])), Math.max(1, Math.round(q[1] - p[1]))];
			out = blank(source);
			for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) { const u = l + ((((x - l) % tw) + tw) % tw), v = t + ((((y - t) % th) + th) % th); if (u >= 0 && v >= 0 && u < w && v < h) out.data.set(data.subarray((v * w + u) * 4, (v * w + u) * 4 + 4), o); }
		}
		else if (kind === 'feImage') out = as(await image(a, boxOf(a)), false, plain);
		if (!out) { warn(`the ${kind} of filters in the SVG file is left out where there is no browser`); out = input(); }
		// Its own part of the whole, if it says one.
		const box = boxOf(a);
		if (out === last.layer || out === start.layer) out = { w, h, data: out.data.slice() };
		within(box, out);
		last = { layer: out, plain, box };
		if (a['result']) done.set(a['result'], last);
	}
	return filter.children.length ? as(last.layer, last.plain, false) : blank(source);
}
