// What LightWave's nodes make of pictures, colors, numbers and materials before a surface has them. Loaded on demand; imports nothing.
import type { GeometryData, TextureData } from '../core/index.ts';
import type { Texture } from './lwo-textures.ts';
import type { Spot, Spots } from './lwo-unfold.ts';
import type { MapKey, ModelMap, ModelMaterial } from './load.ts';

type Color = readonly number[];
/** @internal A color for each spot: red, green, blue and alpha. Without pictures, it is the same everywhere, unless it is `solid`: it depends on where a spot is. */
export interface Field { readonly from: readonly ModelMap[]; readonly solid?: boolean; at(pick: (map: ModelMap) => Color, spot?: Spot): Color }
/** @internal What of the file's nodes this takes. */
export interface NodeSource {
	kind(node: string): string;
	/** The node that goes into an input, and which of its outputs. */
	link(node: string, input: RegExp): readonly [node: string, output: string] | undefined;
	/** A node's own number or color for an input: by its name, or as the `i`th of `n`. */
	own(node: string, input: RegExp, i: number, n: number): Color | undefined;
	/** The picture of a node, placed. */
	picture(node: string): ModelMap | undefined;
	/** Patterns by the names of their nodes. */
	texture?(kind: string): Texture | undefined;
	warn(message: string): void;
}
type Look = Pick<ModelMaterial, 'data' | 'maps' | 'physical'>;

/** @internal */
export const still = (c: Color): Field => ({ from: [], at: () => c });
/** @internal */
export const pictured = (map: ModelMap): Field => ({ from: [map], at: (pick) => pick(map) });
export const varies = (f: Field): boolean => !!f.from.length || !!f.solid;
const make = (of: readonly Field[], how: (...c: Color[]) => Color): Field => { const from = [...new Set(of.flatMap((f) => f.from))], solid = of.some((f) => f.solid), at: Field['at'] = (pick, spot) => how(...of.map((f) => f.at(pick, spot))); return from.length || solid ? { from, solid, at } : still(at(() => [])); };
/** What pictures were made of. */
const fields = new WeakMap<ModelMap, Field>(), fieldIn = (map: ModelMap): Field => fields.get(map) ?? pictured(map);
const gray = (c: Color): number => c[0]! * 0.299 + c[1]! * 0.587 + c[2]! * 0.114, cut = (x: number, lo = 0, hi = 1): number => Math.max(lo, Math.min(hi, x));
/** Works on red, green and blue alike. */
const each = (how: (...x: number[]) => number) => (...c: Color[]): Color => [...[0, 1, 2].map((k) => how(...c.map((x) => x[k]!))), c[0]![3]!];

/** As the Mixer lays a color on another, in its order. */
const BLENDS: readonly ((b: number, f: number, k: number) => number)[] = [(_, f) => f, (b, f) => b + f, (b, f) => b - f, (b, f) => b * f, (b, f) => 1 - (1 - b) * (1 - f), Math.min, Math.max, (b, f) => Math.abs(b - f), (b, f) => 1 - Math.abs(1 - b - f), (b, f) => (f < 1 ? Math.min(1, b / (1 - f)) : 1), (b, f) => (f > 0 ? 1 - Math.min(1, (1 - b) / f) : 0), ...[0, 1, 2].map((n) => (b: number, f: number, k: number) => (k === n ? f : b))];
const two = [[/^(a|in ?1?|bg.*)$/i, 0], [/^(b|in ?2|fg.*|by|exponent)$/i, 1]] as const, one = [[/^(in.*|a|color|value)$/i, 0]] as const;
/** Which nodes can be worked out: their inputs, with what those are if nothing says, and what comes out. */
const NODES: readonly (readonly [kind: RegExp, inputs: readonly (readonly [name: RegExp, or: number])[], how: (...c: Color[]) => Color])[] = [
	[/^mix/, [[/^(bg|a$)/i, 0], [/^(fg|b$)/i, 1], [/^blend/i, 0], [/^(opacity|alpha|mix)/i, 1]], (b, f, how, by) => { const blend = BLENDS[Math.round(how![0]!)] ?? BLENDS[0]!, t = cut(gray(by!)); return [...[0, 1, 2].map((k) => b![k]! + (blend(b![k]!, f![k]!, k) - b![k]!) * t), b![3]!]; }],
	[/^invert/, one, each((x) => 1 - x)],
	[/^gamma/, [one[0], [/^gamma/i, 1]], each((x, g) => Math.max(0, x) ** (1 / (g || 1)))],
	[/^add/, two, each((a, b) => a + b)],
	[/^sub/, two, each((a, b) => a - b)],
	[/^multiply/, two, each((a, b) => a * b)],
	[/^divide/, two, each((a, b) => (b ? a / b : 0))],
	[/^pow/, two, each((a, b) => Math.max(0, a) ** b)],
	[/^min/, two, each(Math.min)],
	[/^max/, two, each(Math.max)],
	[/^abs/, one, each(Math.abs)],
	[/^(arc ?|a)?(co)?(sin|tan|s$|sh$)[a-z]*$/, one, () => []],
	[/^(floor|ceil|round|sign|sqrt|square root|fraction|reciprocal|negate|exp|log)/, one, () => []],
	[/^mod(ulo)?$/, two, each((a, b) => (b ? a - b * Math.floor(a / b) : 0))],
	[/^average/, two, each((a, b) => (a + b) / 2)],
	[/^bias/, [one[0], [/^bias/i, 0.5]], each((x, b) => Math.max(0, x) ** (Math.log(cut(b, 1e-3, 0.999)) / Math.log(0.5)))],
	[/^gain/, [one[0], [/^gain/i, 0.5]], each((x, g) => { const k = Math.log(1 - cut(g, 1e-3, 0.999)) / Math.log(0.5); return x < 0.5 ? (2 * Math.max(0, x)) ** k / 2 : 1 - (2 * Math.max(0, 1 - x)) ** k / 2; })],
	[/^wrap/, [one[0], [/^(low|min)/i, 0], [/^(high|max)/i, 1]], each((x, a, b) => a + (b > a ? (((x - a) % (b - a)) + (b - a)) % (b - a) : 0))],
	[/^(modulate|scale$|scale )/, [one[0], [/^(scale|b$|amplitude|mod)/i, 1]], each((x, k) => x * k)],
	[/^length/, one, (c) => { const l = Math.hypot(c![0]!, c![1]!, c![2]!); return [l, l, l, 1]; }],
	[/^normalize/, one, (c) => { const l = Math.hypot(c![0]!, c![1]!, c![2]!) || 1; return [c![0]! / l, c![1]! / l, c![2]! / l, 1]; }],
	[/^distance/, two, (a, b) => { const l = Math.hypot(a![0]! - b![0]!, a![1]! - b![1]!, a![2]! - b![2]!); return [l, l, l, 1]; }],
	[/^dot/, two, (a, b) => { const l = a![0]! * b![0]! + a![1]! * b![1]! + a![2]! * b![2]!; return [l, l, l, 1]; }],
	[/^cross/, two, (a, b) => [...[0, 1, 2].map((k) => a![(k + 1) % 3]! * b![(k + 2) % 3]! - a![(k + 2) % 3]! * b![(k + 1) % 3]!), 1]],
	[/^make vector|^vector make/, [[/^x/i, 0], [/^y/i, 0], [/^z/i, 0]], (r, g, b) => [gray(r!), gray(g!), gray(b!), 1]],
	[/^(luminance|grayscale|(color )?scalar$|color to scalar)/, one, (c) => { const l = gray(c!); return [l, l, l, c![3]!]; }],
	[/^hsv ?(2|to) ?rgb/, [[/^h/i, 0], [/^s/i, 0], [/^v/i, 0]], (h, s, v) => [...[5, 3, 1].map((n) => { const k = (((n + gray(h!) / 60) % 6) + 6) % 6; return gray(v!) * (1 - gray(s!) * cut(Math.min(k, 4 - k))); }), 1]],
	// How light falls on them is up to the material: what counts is their color.
	[/^(lambert|oren|minnaert|translucen|blinn|phong|cook|anisotropic|subsurface)/, [[/^(color|diffuse|surface color|bg)/i, 0.8]], (c) => c!],
	[/^clamp/, [one[0], [/^(low|min)/i, 0], [/^(high|max)/i, 1]], each(cut)],
	[/^smooth ?step/, [one[0], [/^begin/i, 0], [/^end/i, 1]], each((x, a, b) => { const t = cut((x - a!) / (b! - a! || 1e-9)); return t * t * (3 - 2 * t); })],
	[/^make color/, [[/^r/i, 0], [/^g/i, 0], [/^b/i, 0]], (r, g, b) => [gray(r!), gray(g!), gray(b!), 1]],
	[/^color tool/, [[/^(color|in)/i, 0], [/^hue/i, 0], [/^sat/i, 1], [/^bright/i, 1], [/^contrast/i, 0]], (c, hue, sat, bright, contrast) => {
		// Round the gray diagonal, away from gray, and away from the middle.
		const a = (hue![0]! * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a) / Math.sqrt(3), turned = [0, 1, 2].map((k) => { const [x, y, z] = [c![k]!, c![(k + 1) % 3]!, c![(k + 2) % 3]!]; return x * cos + ((x + y + z) / 3) * (1 - cos) + (z - y) * sin; }), g = gray(turned);
		return [...turned.map((x) => ((g + (x - g) * sat![0]!) * bright![0]! - 0.5) * (1 + contrast![0]!) + 0.5), c![3]!];
	}],
];
const PLAINLY: Readonly<Record<string, (x: number) => number>> = { sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: (x) => Math.asin(cut(x, -1)), acos: (x) => Math.acos(cut(x, -1)), atan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, flo: Math.floor, cei: Math.ceil, rou: Math.round, sig: Math.sign, sqr: (x) => Math.sqrt(Math.max(0, x)), squ: (x) => Math.sqrt(Math.max(0, x)), fra: (x) => x - Math.floor(x), rec: (x) => (x ? 1 / x : 0), neg: (x) => -x, exp: Math.exp, log: (x) => (x > 0 ? Math.log(x) : 0) };
const known = (kind: string): (typeof NODES)[number] | undefined => { const name = kind.toLowerCase().replace(/^(scalar|vector|color|math)[ :]+(?!tool)/, '').replace(/^colour/, 'color'); const rule = NODES.find(([k]) => k.test(name)), short = name.replace(/^arc ?/, 'a').replace(/(e|gent)$/, ''), how = PLAINLY[short] ?? PLAINLY[short.slice(0, 4)] ?? PLAINLY[short.slice(0, 3)]; return rule?.[1] === one && how && !/^(invert|abs|length|normalize|lum|gray|scalar|color)/.test(name) ? [rule[0], one, each(how)] : rule; };

/** @internal What comes out of a node, if it can be worked out. */
export function fieldOf(node: string, output: string, file: NodeSource, depth = 0): Field | undefined {
	const kind = file.kind(node), rule = known(kind), out = (f: Field): Field => { const k = ['red', 'green', 'blue', 'alpha'].indexOf(output.toLowerCase()); return k < 0 && !/^luma/i.test(output) ? f : make([f], (c) => { const x = k < 0 ? gray(c) : c[k]!; return [x, x, x, 1]; }); };
	if (depth > 32) return undefined;
	if (kind === 'Image') { const map = file.picture(node); return map && out(pictured(map)); }
	if (/^(spot|position|world)/i.test(kind)) return /normal/i.test(output) ? { from: [], solid: true, at: (_, s) => [s!.n[0]!, s!.n[1]!, -s!.n[2]!, 1] } : /incid|angle/i.test(output) ? undefined : { from: [], solid: true, at: (_, s) => [...s!.p, 1] };
	const texture = file.texture?.(kind);
	if (texture) {
		// A color on another, as much as the texture says there.
		const input = (name: RegExp, or: Color): Field => { const from = file.link(node, name); return (from && fieldOf(...from, file, depth + 1)) || still(file.own(node, name, -1, 0) ?? or); }, all = (n: number): Color => [n, n, n, 1];
		file.warn(`the ${kind} of a LightWave surface is drawn with a pattern that looks like it, but isn't the same`);
		return make([input(/^(bg|mortar col)/i, all(0)), input(/^(fg|color|brick)/i, all(1)), input(/^opacity/i, all(1)), input(/^contrast/i, all(0)), input(/^scale/i, all(1)), input(/^(position|center)/i, all(0)), input(/^(freq|octave)/i, all(4)), input(/^(thick|width|mortar)(?! col)/i, all(0.1)), { from: [], solid: true, at: (_, s) => [...s!.p, 1] }], (bg, fg, opacity, contrast, scale, at, many, wide, p) => {
			const [x, y, z] = [0, 1, 2].map((k) => (p![k]! - at![k]!) / (scale![k] || 1)) as [number, number, number], raw = texture(x, y, z, cut(Math.round(many![0]!), 1, 8), wide![0]!), k = cut((raw - 0.5) * (1 + contrast![0]!) + 0.5) * gray(opacity!);
			return /bump|alpha|function|value/i.test(output) ? all(k) : [...[0, 1, 2].map((c) => bg![c]! + (fg![c]! - bg![c]!) * k), 1];
		});
	}
	if (!rule) { const c = /^(color|scalar|constant|vector|integer)\b/i.test(kind) ? file.own(node, /./, 0, 1) : undefined; return c && still(c); }
	const inputs = rule[1].map(([name, or], i): Field | undefined => {
		const from = file.link(node, name);
		if (from) return fieldOf(...from, file, depth + 1);
		const c = file.own(node, name, i, rule[1].length);
		// What a picture goes through does nothing without its numbers.
		if (!c && i === rule[1].length - 1 && /^gamma/i.test(kind)) file.warn('a LightWave node says nothing of how strong it is, and changes nothing');
		return still(c ?? [or, or, or, 1]);
	});
	return inputs.every((f) => f) ? out(make(inputs as Field[], rule[2])) : undefined;
}

const isColor = (slot: string): boolean => /^(baseC|emissive|sheenC)/.test(slot);
/** @internal A picture of a field, for a slot of a material. */
export function paint(field: Field, slot: MapKey, name: string, spots?: Spots): ModelMap {
	const [first, ...more] = field.from;
	// As it is in the file.
	const color = isColor(slot), light = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return !color ? c : c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }), dark = (c: number): number => 255 * (!color ? c : c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
	const made: ModelMap = {
		file: first ? `${name} of ${first.file}` : name,
		clamp: !!spots || (!!first?.clamp && more.every((m) => m.clamp)),
		async pixels(open) {
			const pictures = new Map(await Promise.all(field.from.map(async (m) => [m, await open(m)] as const))), all = [...pictures.values()], width = spots?.size ?? Math.max(...all.map((p) => p.width)), height = spots?.size ?? Math.max(...all.map((p) => p.height)), data = new Uint8Array(width * height * 4);
			let x = 0, y = 0, spot: Spot | undefined;
			const pick = (map: ModelMap): Color => {
				const { width: w, height: h, data } = pictures.get(map)! as TextureData & { data: Uint8Array }, u = (spot ? spot.u : (x + 0.5) / width) * w - 0.5, v = (spot ? spot.v : (y + 0.5) / height) * h - 0.5, i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j, c = [0, 0, 0, 0];
				for (const [a, b, by] of [[i, j, (1 - s) * (1 - t)], [i + 1, j, s * (1 - t)], [i, j + 1, (1 - s) * t], [i + 1, j + 1, s * t]] as const) {
					if (!by) continue;
					const o = ((map.clamp ? cut(b, 0, h - 1) : ((b % h) + h) % h) * w + (map.clamp ? cut(a, 0, w - 1) : ((a % w) + w) % w)) * 4;
					for (let k = 0; k < 3; k++) c[k]! += light[data[o + k]!]! * by;
					c[3]! += (data[o + 3]! / 255) * by;
				}
				return c;
			};
			for (let o = 0; y < height; y++) for (x = 0; x < width; x++, o += 4) { if (spots && !(spot = spots.at(o / 4))) continue; let c = field.at(pick, spot); if (spot && slot === 'normalTexture') { const [a, b] = [c[0]! * 2 - 1, c[1]! * 2 - 1], m = spot.turn; c = [(m[0]! * a + m[1]! * b + 1) / 2, (m[2]! * a + m[3]! * b + 1) / 2, c[2]!, c[3]!]; } for (let k = 0; k < 3; k++) data[o + k] = Math.round(dark(cut(c[k]!))); data[o + 3] = Math.round(cut(c[3]!) * 255); }
			if (spots) {
				// Beside the surface, what it is on the whole: far away, that blends in.
				const sum = [0, 0, 0, 0];
				let n = 0;
				for (let i = 0; i < data.length; i += 4) if (spots.at(i / 4)) { for (let k = 0; k < 4; k++) sum[k]! += data[i + k]!; n++; }
				for (let i = 0; i < data.length; i += 4) if (!spots.at(i / 4)) for (let k = 0; k < 4; k++) data[i + k] = sum[k]! / (n || 1);
			}
			return { width, height, format: 'rgba8unorm', data };
		},
	};
	fields.set(made, field);
	return made;
}
/** @internal Whether any of a material's pictures depend on where a spot is. */
export const isSolid = ({ maps = {} }: Look): boolean => Object.values(maps).some((m) => m && fields.get(m)?.solid);
/** @internal Such a material for one thing: its faces laid out, and pictures of what they look like. `pivot`: where its middle is. */
export async function bakeLook(look: ModelMaterial, g: GeometryData, pivot: readonly number[]): Promise<{ look: ModelMaterial; geometry: GeometryData }> {
	const { geometry, spots } = (await import('./lwo-unfold.ts')).unfold(g, 1024), maps: Partial<Record<MapKey, ModelMap>> = {};
	// LightWave's own Z runs the other way.
	const placed: Spots = { size: spots.size, at(i) { const s = spots.at(i); if (s) (s.p[0]! += pivot[0]!), (s.p[1]! += pivot[1]!), (s.p[2] = -(s.p[2]! + pivot[2]!)); return s; } };
	for (const [slot, map] of Object.entries(look.maps ?? {}) as [MapKey, ModelMap | undefined][]) if (map) maps[slot] = paint(fieldIn(map), slot, `${look.name} ${slot}`, placed);
	return { look: { ...look, maps }, geometry };
}

const SLOTS = { baseColorTexture: 'baseColor', emissiveTexture: 'emissiveFactor', roughnessTexture: 'roughness', metalnessTexture: 'metallic', bumpTexture: 'bumpScale', normalTexture: 'normalScale' } as const;
/** What a material has of a thing that it says nothing about. */
const PLAIN: Readonly<Record<string, Color>> = { baseColor: [0.8, 0.8, 0.8, 1], emissiveFactor: [0, 0, 0], roughness: [1], metallic: [0], normalScale: [1], specularFactor: [1], sheenColor: [1, 1, 1] };

/** @internal Two materials as one: the second as far as `by` says, or both on top of each other. */
export function mixLooks(a: Look, b: Look, by: Field | undefined): Look {
	const data: Record<string, unknown> = { ...b.data, ...a.data }, maps: Partial<Record<MapKey, ModelMap>> = {}, t = by ?? still([0.5, 0.5, 0.5, 1]), mean = varies(t) ? 0.5 : cut(gray(t.at(() => [])));
	const numbers = (l: Look, key: string): Color => { const x = (l.data as Record<string, unknown>)[key]; return (typeof x === 'number' ? [x] : (x as Color | undefined)) ?? PLAIN[key] ?? [0]; }, wide = (c: Color): Color => (c.length > 1 ? [c[0]!, c[1]!, c[2]!, c[3] ?? 1] : [c[0]!, c[0]!, c[0]!, 1]);
	// Their light adds up; of all else there is as much as of one.
	const mixed = (x: Color, y: Color, key: string, t: number): number[] => x.map((c, k) => (!by && k < 3 && /^(base|emi)/.test(key) ? c + y[k]! : c + (y[k]! - c) * t));
	const done = new Set<string>(['alphaMode']);
	for (const [slot, key] of Object.entries(SLOTS) as [MapKey, string][]) {
		const [p, q] = [a.maps?.[slot], b.maps?.[slot]], [m, n] = [numbers(a, key), numbers(b, key)];
		if (!p && !q && (!varies(t) || /^(bump|normal)/.test(slot) || m.join() === n.join())) continue;
		done.add(key);
		// Where one has no picture: flat, or its color alone.
		const bent = slot === 'normalTexture', none = still(bent ? [0.5, 0.5, 1, 1] : slot === 'bumpTexture' ? [0, 0, 0, 1] : [1, 1, 1, 1]), top = bent ? 1 : slot === 'baseColorTexture' ? 1 : Math.max(...m.slice(0, 3), ...n.slice(0, 3)) || 1;
		const side = (map: ModelMap | undefined, c: Color): Field => make([map ? fieldIn(map) : none], (x) => x.map((v, k) => (bent && k < 2 ? 0.5 + (v - 0.5) * c[0]! : bent ? v : (v * wide(c)[k]!) / (k < 3 ? top : 1))));
		maps[slot] = paint(make([side(p, m), side(q, n), t], (x, y, t) => mixed(x, y, key, cut(gray(t)))), slot, 'a mix');
		data[key] = m.length > 1 ? [top, top, top, 1].slice(0, m.length) : top;
	}
	for (const key of new Set([...Object.keys(a.data), ...Object.keys(b.data)])) if (!done.has(key) && !/^double/.test(key)) { const [m, n] = [numbers(a, key), numbers(b, key)], c = mixed(m, n, key, mean); data[key] = c.length > 1 ? c : c[0]; }
	const physical = a.physical || b.physical;
	return { data, maps, ...(physical ? { physical } : {}) };
}
