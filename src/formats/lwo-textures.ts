// Patterns that LightWave works out from where a spot is: noise, veins, wood, bricks and more. Loaded on demand; imports nothing.
// They look like LightWave's, but are of this library's own making: no two spots need be the same.

/** Evenly spread numbers of whole ones, 0 to 1. */
const dice = (x: number, y: number, z: number, k = 0): number => { let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1) ^ Math.imul(k, 0x85ebca6b); h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; };
/** Smooth hills, -1 to 1. */
const noise = (x: number, y: number, z: number): number => {
	const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), a = x - i, b = y - j, c = z - k, ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10), [u, v, w] = [ease(a), ease(b), ease(c)];
	let sum = 0;
	for (let n = 0; n < 8; n++) { const p = n & 1, q = (n >> 1) & 1, r = n >> 2, h = Math.floor(dice(i + p, j + q, k + r) * 12), [d, e, f] = [a - p, b - q, c - r], s = h < 8 ? d : e, t = h < 4 ? e : h < 8 || h > 9 ? f : -f; sum += (p ? u : 1 - u) * (q ? v : 1 - v) * (r ? w : 1 - w) * ((h & 1 ? -s : s) + (h & 2 ? -t : t)); }
	return sum;
};
/** Hills on hills, each half as big; `bend` changes each. */
const pile = (x: number, y: number, z: number, many: number, bend = (n: number): number => n): number => { let sum = 0, all = 0; for (let n = 0, f = 1; n < many; n++, f *= 2) { sum += bend(noise(x * f + n * 17.3, y * f, z * f)) / f; all += 1 / f; } return sum / all; };
/** How far the nearest of points strewn about is, and the next. */
const near = (x: number, y: number, z: number): [number, number] => { const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z); let one = 9, two = 9; for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (let c = k - 1; c <= k + 1; c++) { const d = Math.hypot(a + dice(a, b, c, 1) - x, b + dice(a, b, c, 2) - y, c + dice(a, b, c, 3) - z); if (d < one) (two = one), (one = d); else if (d < two) two = d; } return [one, two]; };
const part = (x: number): number => x - Math.floor(x), step = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const waves = (x: number, y: number, z: number, many: number): number => { let sum = 0; for (let n = 0; n < many; n++) sum += Math.sin((Math.hypot(x - dice(n, 1, 0) * 8 + 4, y - dice(n, 2, 0) * 8 + 4, z - dice(n, 3, 0) * 8 + 4) + dice(n, 4, 0)) * 2 * Math.PI); return 0.5 + sum / many / 2; };

/** @internal How much of its second color a texture has at a spot, 0 to 1. `many`: how fine it is; `wide`: how wide its lines are. */
export type Texture = (x: number, y: number, z: number, many: number, wide: number) => number;
const TEXTURES: readonly (readonly [kind: RegExp, how: Texture])[] = [
	[/checker/i, (x, y, z) => Math.abs(Math.floor(x + 1e-6) + Math.floor(y + 1e-6) + Math.floor(z + 1e-6)) % 2],
	[/^grid/i, (x, y, z, _, wide) => +[x, y, z].some((v) => Math.abs(v - Math.round(v)) * 2 < wide)],
	[/brick/i, (x, y, z, _, wide) => { const row = Math.floor(y * 2), on = part(row / 2) ? 0.5 : 0; return +(part(y * 2) > wide * 2 && part(x + on) > wide && part(z + on) > wide); }],
	[/parquet/i, (x, y, _, __, wide) => { const [a, b] = (Math.floor(x) + Math.floor(y)) % 2 ? [x, y] : [y, x]; return part(a * 4) < wide * 2 || part(b) < wide / 2 ? 0 : 1; }],
	[/honeycomb/i, (x, y, _, __, wide) => { const r = Math.sqrt(3), at = (u: number, v: number): number => { const [a, b] = [Math.abs(u - Math.round(u)), Math.abs(v - Math.round(v / r) * r)]; return Math.max(a, a / 2 + (b * r) / 2); }, d = Math.min(at(x, y), at(x + 0.5, y + r / 2)); return +(d > 0.5 - wide / 2); }],
	[/marble/i, (x, y, z, many) => (0.5 + 0.5 * Math.sin((x + 1.5 * pile(x, y, z, many)) * 2 * Math.PI)) ** 4],
	[/wood/i, (x, y, z, many) => part(Math.hypot(x, y) * 4 + 0.6 * pile(x, y, z / 4, many)) ** 2],
	[/vein|ridge/i, (x, y, z, many) => pile(x, y, z, many, (n) => 1 - Math.min(1, Math.abs(n) * 2)) ** 3],
	[/crust/i, (x, y, z) => 1 - step(0.25, 0.5, near(x, y, z)[0])],
	[/pebble|cell|glass/i, (x, y, z) => { const [a, b] = near(x, y, z); return step(0, 0.3, b - a); }],
	[/crumple/i, (x, y, z, many) => { let sum = 0; for (let n = 0, f = 1; n < Math.min(4, many); n++, f *= 2) sum += near(x * f, y * f, z * f)[0] / f / 2; return Math.min(1, sum); }],
	[/dent/i, (x, y, z, many) => Math.min(1, (pile(x, y, z, many, Math.abs) * 2.5) ** 3)],
	[/ripple/i, (x, y, z, many) => waves(x, y, z, Math.max(1, many))],
	[/underwater/i, (x, y, z, many) => waves(x, y, z, Math.max(3, many)) ** 6 * 4],
	[/cyclone|hurricane|coriolis/i, (x, y, z, many) => { const a = 3 / (0.3 + Math.hypot(x, y)), [c, s] = [Math.cos(a), Math.sin(a)]; return step(0.2, 0.6, pile(x * c - y * s, x * s + y * c, z, many, Math.abs) * 2); }],
	[/turbulence|smoky|rust/i, (x, y, z, many) => Math.min(1, pile(x, y, z, many, Math.abs) * 2.2)],
	[/noise|fbm|fractal|terrain|value/i, (x, y, z, many) => 0.5 + 0.8 * pile(x, y, z, many)],
];
/** @internal */
export const textureOf = (kind: string): Texture | undefined => TEXTURES.find(([k]) => k.test(kind))?.[1];
