// MaterialX surfaces as the engine's materials: their numbers, their pictures, and what simple nodes do to either.
// Loaded on demand; imports nothing at run time.
import type { MaterialData } from '../core/index.ts';
import type { MapKey, ModelMap, ModelMaterial } from './load.ts';

/** A node of a material, wherever it is kept. */
export interface GraphNode {
	/** `image`, `multiply`, `standard_surface`, … */
	readonly kind: string;
	/** An input's value, or the node it comes from. */
	input(name: string): number | string | boolean | ArrayLike<number> | { readonly node: GraphNode; readonly out: string } | undefined;
}
/** Numbers, or a picture times numbers. */
interface Value {
	readonly n: readonly number[];
	readonly map?: ModelMap;
	/** Which of the picture's channels, when it is one. */
	readonly channel?: number;
	/** Heights, to be shaded as bumps. */
	readonly bump?: boolean;
}
type Move = readonly [a: number, b: number, c: number, d: number, x: number, y: number];

// The same things in the same order, as each kind of surface names them.
const KEYS = 'base color metal rough spec specColor ior trans transColor sheen sheenColor sheenRough coat coatRough coatNormal film filmIor filmOn glow glowColor alpha normal aniso turn ao dispersion cut thick far'.split(' ');
const SURFACES: Readonly<Record<string, readonly [names: string, defaults: Readonly<Record<string, number>>]>> = {
	standard_surface: ['base base_color metalness specular_roughness specular specular_color specular_IOR transmission transmission_color sheen sheen_color sheen_roughness coat coat_roughness coat_normal thin_film_thickness thin_film_IOR - emission emission_color opacity normal specular_anisotropy specular_rotation', { color: 0.8, rough: 0.2, sheenRough: 0.3, coatRough: 0.1, filmOn: 1, filmIor: 1.5 }],
	open_pbr_surface: ['base_weight base_color base_metalness specular_roughness specular_weight specular_color specular_ior transmission_weight transmission_color fuzz_weight fuzz_color fuzz_roughness coat_weight coat_roughness geometry_coat_normal thin_film_thickness thin_film_ior thin_film_weight emission_luminance emission_color geometry_opacity geometry_normal specular_roughness_anisotropy', { color: 0.8, rough: 0.3, sheenRough: 0.5, film: 0.5, filmIor: 1.4 }],
	gltf_pbr: ['- base_color metallic roughness specular specular_color ior transmission attenuation_color - sheen_color sheen_roughness clearcoat clearcoat_roughness clearcoat_normal iridescence_thickness iridescence_ior iridescence emissive_strength emissive alpha normal anisotropy_strength anisotropy_rotation occlusion dispersion alpha_cutoff thickness attenuation_distance', { metal: 1, rough: 1, sheen: 1, sheenColor: 0, film: 100, filmIor: 1.3, glow: 1, glowColor: 0 }],
	UsdPreviewSurface: ['- diffuseColor metallic roughness - - ior - - - - - clearcoat clearcoatRoughness - - - - - emissiveColor opacity normal - - occlusion - opacityThreshold', { color: 0.18, rough: 0.5, coatRough: 0.01, glow: 1, glowColor: 0 }],
	realitykit_pbr: ['- baseColor metallic roughness - - - - - - - - clearcoat clearcoatRoughness clearcoatNormal - - - - emissiveColor opacity normal - - ambientOcclusion - opacityThreshold', { rough: 0.5, glow: 1, glowColor: 0 }],
	realitykit_unlit: ['- color - - - - - - - - - - - - - - - - - - opacity - - - - - opacityThreshold', {}],
	surface_unlit: ['emission emission_color - - - - - - - - - - - - - - - - - - opacity', {}],
};
const REST: Readonly<Record<string, number>> = { base: 1, color: 1, spec: 1, specColor: 1, ior: 1.5, transColor: 1, sheenColor: 1, glowColor: 1, alpha: 1, ao: 1 };
const TWO: Readonly<Record<string, (a: number, b: number) => number>> = { multiply: (a, b) => a * b, divide: (a, b) => a / b, add: (a, b) => a + b, subtract: (a, b) => a - b, power: (a, b) => a ** b, max: Math.max, min: Math.min, modulo: (a, b) => a - b * Math.floor(a / b) };
const ONE: Readonly<Record<string, (x: number) => number>> = { absval: Math.abs, sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, floor: Math.floor, ceil: Math.ceil, exp: Math.exp, sign: Math.sign };
const IF: Readonly<Record<string, (a: number, b: number) => boolean>> = { ifgreater: (a, b) => a > b, ifgreatereq: (a, b) => a >= b, ifequal: (a, b) => a === b };

/** What kind of surface that is, if one of those here. */
export const isSurface = (kind: string): boolean => kind in SURFACES;
/** The kind of node that a definition's name tells: `ND_multiply_color3FA` is a `multiply`. */
export const kindOf = (id: string): string => id.replace(/^ND_/, '').replace(/(_(float|integer|boolean|string|filename|surfaceshader|half|(color|vector|half|matrix)\d\w*|\d+))+$/, '');

/** A surface as a material. `uv`: the name of the UVs its pictures are laid out by, if it says one. */
export function surfaceOf(name: string, surface: GraphNode, warn: (message: string) => void): ModelMaterial & { uv: string | undefined } {
	let uv: string | undefined;
	const simpler = (what: string): void => warn(`the material ${name} is drawn simpler than it is: ${what}`);
	const list = (v: unknown): number[] | undefined => (typeof v === 'number' ? [v] : typeof v === 'boolean' ? [+v] : v && typeof v === 'object' && 'length' in v ? Array.from(v as ArrayLike<number>) : undefined);
	const each = (a: readonly number[], b: readonly number[], f: (a: number, b: number) => number): number[] => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => f(a[i] ?? a[0]!, b[i] ?? b[0]!));
	const word = (node: GraphNode, input: string): string | undefined => { const v = node.input(input); return typeof v === 'string' ? v : undefined; };
	const then = (m: Move, [a, b, c, d, x, y]: Move): Move => [a * m[0] + c * m[1], b * m[0] + d * m[1], a * m[2] + c * m[3], b * m[2] + d * m[3], a * m[4] + c * m[5] + x, b * m[4] + d * m[5] + y];
	const turned = (degrees: number): Move => { const s = Math.sin((degrees * Math.PI) / 180), c = Math.cos((degrees * Math.PI) / 180); return [c, -s, s, c, 0, 0]; };
	/** Where in the picture: what is done to the UVs on the way. */
	const layout = (node: GraphNode, input: string, depth: number): Move => {
		const from = node.input(input), same: Move = [1, 0, 0, 1, 0, 0];
		if (!from || typeof from !== 'object' || !('node' in from) || depth > 32) return same;
		const at = from.node, two = (key: string, or: number): [number, number] => { const v = read(at, key, depth)?.n ?? [or]; return [v[0]!, v[1] ?? v[0]!]; };
		if (/^(texcoord|geompropvalue|UsdPrimvarReader)$/.test(at.kind)) { uv ??= word(at, 'geomprop') ?? word(at, 'varname'); return same; }
		if (at.kind === 'place2d') {
			const [px, py] = two('pivot', 0), [sx, sy] = two('scale', 1), [ox, oy] = two('offset', 0), size: Move = [1 / sx, 0, 0, 1 / sy, 0, 0], turn = turned(two('rotate', 0)[0]), shift: Move = [1, 0, 0, 1, -ox, -oy];
			return [[1, 0, 0, 1, -px, -py] as Move, ...(two('operationorder', 0)[0] ? [shift, turn, size] : [size, turn, shift]), [1, 0, 0, 1, px, py] as Move].reduce(then, layout(at, 'texcoord', depth + 1));
		}
		if (at.kind === 'rotate2d') return then(layout(at, 'in', depth + 1), turned(two('amount', 0)[0]));
		if (at.kind === 'UsdTransform2d') { const [sx, sy] = two('scale', 1), [x, y] = two('translation', 0); return [[sx, 0, 0, sy, 0, 0] as Move, turned(-two('rotation', 0)[0]), [1, 0, 0, 1, x, y] as Move].reduce(then, layout(at, 'in', depth + 1)); }
		if (at.kind in TWO) {
			const op = at.kind, side = typeof at.input('in1') === 'object' && 'node' in (at.input('in1') as object) ? 'in1' : 'in2', [x, y] = two(side === 'in1' ? 'in2' : 'in1', op === 'multiply' || op === 'divide' ? 1 : 0), m = layout(at, side, depth + 1);
			if (op === 'multiply') return then(m, [x, 0, 0, y, 0, 0]);
			if (op === 'divide') return then(m, [1 / x, 0, 0, 1 / y, 0, 0]);
			if (op === 'add' || op === 'subtract') return then(m, [1, 0, 0, 1, op === 'add' ? x : -x, op === 'add' ? y : -y]);
		} else if (/^(dot|convert|combine2)$/.test(at.kind)) return layout(at, at.kind === 'combine2' ? 'in1' : 'in', depth + 1);
		simpler(`the UVs' ${at.kind} is left out`);
		return same;
	};
	const read = (node: GraphNode, input: string, depth = 0): Value | undefined => {
		const v = node.input(input), n = list(v);
		if (n) return { n };
		return v && typeof v === 'object' && 'node' in v && depth < 64 ? result(v.node, v.out, depth + 1) : undefined;
	};
	const result = (node: GraphNode, out: string, depth: number): Value | undefined => {
		const { kind } = node, get = (key: string): Value | undefined => read(node, key, depth), one = (key: string, or: number): readonly number[] => get(key)?.n ?? [or];
		const part = (v: Value | undefined, i: number): Value | undefined => v && (v.map ? { ...v, n: [v.n[i] ?? v.n[0]!], channel: i } : { n: [v.n[i] ?? 0] });
		if (/image$|^UsdUVTexture$|^RealityKitTexture2D$/i.test(kind)) {
			const file = word(node, 'file');
			if (!file) return { n: one('default', 0) };
			const to = (key: string, or: number): [number, number] => { const v = one(key, or); return [v[0]!, v[1] ?? v[0]!]; }, tiled = kind === 'tiledimage', [w, h] = tiled ? to('uvtiling', 1) : [1, 1], [x, y] = tiled ? to('uvoffset', 0) : [0, 0];
			const [a, b, c, d, e, f] = then(layout(node, node.input('texcoord') === undefined ? 'st' : 'texcoord', depth), [w, 0, 0, h, -x, -y]), moved = a !== 1 || b || c || d !== 1 || e || f;
			// V runs up there, and down here.
			const map: ModelMap = { file, clamp: /clamp|constant/.test(word(node, 'uaddressmode') ?? ''), ...(/^(lin_|raw|none|scene_linear)/i.test(word(node, 'file:colorspace') ?? '') ? { linear: true } : {}), ...(moved ? { transform: { matrix: [a, -b, -c, d, c + e, 1 - d - f] } } : {}) }, v: Value = { map, n: [1] };
			return /^out[rgba]$/.test(out) || /^[rgba]$/.test(out) ? part(v, 'rgba'.indexOf(out.at(-1)!)) : v;
		}
		if (/^separate\d$/.test(kind)) return part(get('in'), Math.max(0, 'rgbaxyzw'.indexOf(out.at(-1)!) % 4));
		if (kind === 'extract') return part(get('in'), one('index', 0)[0]!);
		if (kind === 'swizzle') { const v = get('in'), to = [...(word(node, 'channels') ?? 'rgb')].map((c) => Math.max(0, 'rgbaxyzw'.indexOf(c) % 4)); return to.length === 1 ? part(v, to[0]!) : v && !v.map ? { n: to.map((i) => v.n[i] ?? 0) } : v; }
		if (/^combine\d$/.test(kind)) { const all = ['in1', 'in2', 'in3', 'in4'].map(get).filter((v) => v !== undefined); return all.find((v) => v.map) ?? { n: all.flatMap((v) => v.n) }; }
		if (kind === 'normalmap') { const v = get('in'); return v && { ...v, n: one('scale', 1) }; }
		if (kind === 'heighttonormal' || kind === 'bump') { const v = get(kind === 'bump' ? 'height' : 'in'); return v && { ...v, n: one('scale', 1), bump: true }; }
		if (kind === 'constant') return get('value');
		if (kind in IF) return get(IF[kind]!(one('value1', 1)[0]!, one('value2', 0)[0]!) ? 'in1' : 'in2') ?? { n: [0] };
		if (kind === 'mix') {
			const [a, b, t] = [get('bg') ?? { n: [0] }, get('fg') ?? { n: [0] }, get('mix') ?? { n: [0] }] as const;
			if (!t.map && (t.n[0] === 0 || t.n[0] === 1)) return t.n[0] ? b : a;
			if (!a.map && !b.map && !t.map) return { n: each(each(a.n, t.n, (x, u) => x * (1 - u)), each(b.n, t.n, (x, u) => x * u), (x, y) => x + y) };
			simpler('one of what it mixes is left out');
			return a.map ? a : b.map ? b : { n: each(a.n, b.n, (x, y) => (x + y) / 2) };
		}
		const a = get('in') ?? get('in1'), b = get('in2');
		if (!a && !b) return void simpler(`its ${kind} is left out`);
		if (kind in TWO) {
			const f = TWO[kind]!, rest = [kind === 'multiply' || kind === 'divide' || kind === 'power' ? 1 : 0], [x, y] = [a ?? { n: rest }, b ?? { n: rest }];
			if (!x.map && !y.map) return { n: each(x.n, y.n, f) };
			if (kind === 'multiply' || (kind === 'divide' && !y.map)) { if (x.map && y.map) simpler('one of the pictures it multiplies is left out'); return { ...(x.map ? x : y), n: each(x.n, y.n, f) }; }
		} else if (a && !a.map) {
			const { n } = a;
			if (kind in ONE) return { n: n.map(ONE[kind]!) };
			if (kind === 'invert') return { n: each(one('amount', 1), n, (x, y) => x - y) };
			if (kind === 'clamp') return { n: each(each(n, one('low', 0), Math.max), one('high', 1), Math.min) };
			if (kind === 'luminance') return { n: [0.2126 * n[0]! + 0.7152 * (n[1] ?? n[0]!) + 0.0722 * (n[2] ?? n[0]!)] };
		}
		if (!/^(dot|convert|clamp|normalize|saturate)$/.test(kind)) simpler(`its ${kind} is left out`);
		return a?.map ? a : b?.map ? b : a ?? b;
	};

	const [names, or] = SURFACES[surface.kind]!, own = names.split(' '), maps: Partial<Record<MapKey, ModelMap>> = {}, data: { -readonly [K in keyof MaterialData]?: MaterialData[K] } = {};
	const get = (key: string): Value => { const input = own[KEYS.indexOf(key)]; return (input && input !== '-' ? read(surface, input) : undefined) ?? { n: [or[key] ?? REST[key] ?? 0] }; };
	const number = (key: string): number => { const v = get(key); return v.map ? 1 : v.n[0]!; }, color = (v: Value): [number, number, number] => [v.n[0]!, v.n[1] ?? v.n[0]!, v.n[2] ?? v.n[0]!], times = (a: readonly number[], by: number): [number, number, number] => a.map((x) => x * by) as [number, number, number];
	/** A number that a picture may vary, which is to be in that channel of it. */
	const slot = (key: string, to: MapKey, channel?: number): number => {
		const v = get(key);
		if (!v.map) return v.n[0]!;
		if (channel !== undefined && v.channel !== undefined && v.channel !== channel) simpler(`its ${to.replace('Texture', '')} is read from the picture's ${['red', 'green', 'blue'][channel]}`);
		maps[to] = v.map;
		return v.n[0]!;
	};
	const paint = (key: string, to: MapKey): [number, number, number] => { const v = get(key); if (v.map) maps[to] = v.map; return color(v); };
	const unlit = /unlit/.test(surface.kind), clear = get('alpha'), alpha = clear.map ? 1 : clear.n.reduce((a, b) => a + b, 0) / clear.n.length, cut = number('cut'), mode = surface.input('alpha_mode'), trans = number('trans'), base = times(paint('color', 'baseColorTexture'), number('base'));
	if (clear.map && !(clear.channel === 3 && clear.map.file === maps.baseColorTexture?.file)) maps.alphaTexture = clear.map;
	const masked = surface.kind === 'gltf_pbr' ? mode === 1 : cut > 0;
	data.alphaMode = masked ? 'mask' : (clear.map || alpha < 1) && !(surface.kind === 'gltf_pbr' && !mode) ? 'blend' : 'opaque';
	if (masked && own.includes('opacityThreshold')) data.alphaCutoff = cut;
	else if (masked) data.alphaCutoff = cut || 0.5;
	// Glass has its color in what goes through it.
	const glass = surface.kind === 'gltf_pbr' ? [1, 1, 1] : color(get('transColor')), tint = base.map((x, i) => (surface.kind === 'gltf_pbr' ? x : x * (1 - trans) + glass[i]! * trans));
	data.baseColor = [tint[0]!, tint[1]!, tint[2]!, alpha];
	if (unlit) return { name, data, maps, unlit, uv };
	data.metallic = slot('metal', 'metalnessTexture', 2);
	data.roughness = slot('rough', 'roughnessTexture', 1);
	const glow = times(paint('glowColor', 'emissiveTexture'), number('glow'));
	if (glow.some((x) => x)) data.emissiveFactor = glow;
	else delete maps.emissiveTexture;
	slot('ao', 'occlusionTexture', 0);
	const bent = get('normal');
	if (bent.map) (maps[bent.bump ? 'bumpTexture' : 'normalTexture'] = bent.map), bent.n[0] !== 1 && Object.assign(data, bent.bump ? { bumpScale: bent.n[0] } : { normalScale: bent.n[0] });
	// Past here only the physical material can.
	const more: typeof data = {}, coat = slot('coat', 'clearcoatTexture', 0), sheen = times(paint('sheenColor', 'sheenColorTexture'), number('sheen')), film = number('film') * (surface.kind === 'open_pbr_surface' ? 1000 : 1), filmOn = number('filmOn'), spec = number('spec'), specColor = color(get('specColor')), aniso = number('aniso');
	if (number('ior') !== 1.5) more.ior = number('ior');
	if (spec !== 1) more.specularFactor = spec;
	if (specColor.some((x) => x !== 1)) more.specularColor = specColor;
	if (trans) Object.assign(more, { transmission: slot('trans', 'transmissionTexture', 0) }, number('dispersion') ? { dispersion: number('dispersion') } : {}, number('thick') ? { thickness: number('thick'), attenuationColor: color(get('transColor')), ...(number('far') ? { attenuationDistance: number('far') } : {}) } : {});
	if (coat) {
		Object.assign(more, { clearcoat: coat, clearcoatRoughness: slot('coatRough', 'clearcoatRoughnessTexture', 1) });
		const over = get('coatNormal');
		if (over.map) maps.clearcoatNormalTexture = over.map;
	}
	if (sheen.some((x) => x)) Object.assign(more, { sheen: 1, sheenColor: sheen, sheenRoughness: number('sheenRough') });
	else delete maps.sheenColorTexture;
	if (film && filmOn) Object.assign(more, { iridescence: filmOn, iridescenceIOR: number('filmIor'), iridescenceThicknessRange: [film, film] });
	if (aniso) Object.assign(more, { anisotropy: aniso, anisotropyRotation: number('turn') * (surface.kind === 'gltf_pbr' ? 1 : 2 * Math.PI) });
	return { name, data: { ...data, ...more }, maps, uv, ...(Object.keys(more).length ? { physical: true } : {}) };
}
