// Loaded on demand (renderer/index.ts), the first time a material has more textures than the device can sample at
// once. Imports types only, so it shares no module with the code loaded up front.
import type { TextureData } from '../core/index.ts';

/** One texture a material samples: the slots that read it, their UV set and transform, and how much it matters (lower first). */
export interface PackUnit {
	readonly texture: TextureData;
	readonly slots: readonly string[];
	readonly uv: string;
	readonly rank: number;
}

/** Slots in the order they are kept; any other after them. */
const KEEP = ['baseColor', 'gradient', 'matcap', 'normal', 'mr', 'roughness', 'metalness', 'emissive', 'alpha', 'occlusion', 'envMap', 'transmission', 'thickness', 'clearcoat', 'clearcoatRoughness', 'clearcoatNormal', 'sheenColor', 'sheenRoughness', 'specular', 'specularColor', 'iridescence', 'iridescenceThickness', 'anisotropy', 'lightMap', 'bump', 'displacement'];
const rankOf = (slot: string): number => (KEEP.indexOf(slot) + 1 || KEEP.length + 1);

let warned = false;

/**
 * Fits a material's textures (each slot, its texture and UV key) into `budget`: what each texture is sampled from
 * (itself or a merged texture; none if left out). Warns once, naming the slots left out of the device's `units`.
 * Rather than leave any out, it takes `spare` more.
 */
export function fitTextures(slots: ReadonlyArray<{ readonly slot: string; readonly texture: TextureData; readonly uv: string }>, budget: number, model: string, units: number, spare = 0): Map<TextureData, TextureData> {
	const byTex = new Map<TextureData, { texture: TextureData; slots: string[]; uv: string; rank: number }>();
	for (const s of slots) {
		const u = byTex.get(s.texture) ?? { texture: s.texture, slots: [], uv: s.uv, rank: Infinity };
		u.slots.push(s.slot);
		u.rank = Math.min(u.rank, rankOf(s.slot));
		byTex.set(s.texture, u);
	}
	const all = [...byTex.values()].sort((a, b) => a.rank - b.rank);
	const map = new Map<TextureData, TextureData>();
	let groups = packTextures(all, Math.max(budget, 0), model);
	if (spare && groups.reduce((n, g) => n + g.members.length, 0) < all.length) groups = packTextures(all, budget + spare, model);
	for (const g of groups) for (const m of g.members) map.set(all[m]!.texture, g.texture);
	const out = slots.filter((s) => !map.has(s.texture)).map((s) => s.slot);
	if (out.length && !warned) (warned = true), console.warn(`ather3d: a ${model} material needs more textures than the device samples at once (${units}); drawing it without ${out.join(', ')}`);
	return map;
}

/** The channels each slot reads (bits r, g, b, a), where a shading model reads one or two; every other slot reads all four. */
const CHANNELS: Record<string, number> = {
	occlusion: 1, mr: 6, roughness: 2, metalness: 4, alpha: 2,
	clearcoat: 1, clearcoatRoughness: 2, sheenRoughness: 8, transmission: 1, thickness: 2, iridescence: 1, iridescenceThickness: 2,
};
const maskOf = (slot: string, model: string): number => (slot === 'mr' && model === 'skin' ? 7 : slot === 'specular' ? (model === 'physical' ? 8 : 1) : CHANNELS[slot] ?? 15);

interface Group {
	readonly members: number[];
	mask: number;
	/** Color channels (r, g, b) read as sRGB, or as linear data; a texture can't be both. */
	srgb: boolean;
	linear: boolean;
}

/**
 * Fits `units` into `budget` textures: merges textures whose read channels don't overlap (same UV, filtering and
 * wrapping, uncompressed 8-bit) into one, each channel copied to the place it is read from, and past that drops the
 * least important. Returns the textures kept, each with the units it stands for.
 */
export function packTextures(units: readonly PackUnit[], budget: number, model: string): Array<{ readonly members: readonly number[]; readonly texture: TextureData }> {
	const groups: Group[] = units.map((u, i) => {
		const mask = u.slots.reduce((m, s) => m | maskOf(s, model), 0);
		const srgb = u.texture.format === 'rgba8unorm-srgb';
		return { members: [i], mask, srgb: srgb && !!(mask & 7), linear: !srgb && !!(mask & 7) };
	});
	const t = (g: Group) => units[g.members[0]!]!;
	const fits = (a: Group, b: Group): boolean => {
		const x = t(a).texture, y = t(b).texture;
		return !(a.mask & b.mask) && t(a).uv === t(b).uv && !(a.srgb && b.linear) && !(a.linear && b.srgb) &&
			[x, y].every((d) => (d.format === 'rgba8unorm' || d.format === 'rgba8unorm-srgb') && !d.cube && d.data.length === d.width * d.height * 4) &&
			(['wrapS', 'wrapT', 'magFilter', 'minFilter'] as const).every((k) => x[k] === y[k]);
	};
	// The least important first: each merge takes one texture off.
	for (let j = groups.length - 1; j > 0 && groups.length > budget; j--)
		for (let i = j - 1; i >= 0; i--)
			if (fits(groups[i]!, groups[j]!)) {
				const a = groups[i]!, b = groups.splice(j, 1)[0]!;
				a.members.push(...b.members);
				a.mask |= b.mask;
				a.srgb ||= b.srgb;
				a.linear ||= b.linear;
				break;
			}
	return groups.slice(0, budget).map((g) => ({ members: g.members, texture: g.members.length > 1 ? packed(g.members.map((m) => units[m]!), model, g.srgb) : t(g).texture }));
}

/** Merged textures, by their first texture, then by what went into them. */
const made = new WeakMap<TextureData, Map<string, TextureData>>();
const ids = new WeakMap<TextureData, number>();
let next = 0;

/** One texture with each unit's channels in their places, as big as the biggest (smaller ones stretched bilinearly). */
function packed(parts: readonly PackUnit[], model: string, srgb: boolean): TextureData {
	const id = (d: TextureData) => ids.get(d) ?? (ids.set(d, ++next), next);
	const key = parts.map((p) => `${id(p.texture)}:${p.slots.reduce((m, s) => m | maskOf(s, model), 0)}`).join() + (srgb ? 's' : '');
	const cache = made.get(parts[0]!.texture) ?? new Map<string, TextureData>();
	made.set(parts[0]!.texture, cache);
	const got = cache.get(key);
	if (got) return got;
	const W = Math.max(...parts.map((p) => p.texture.width)), H = Math.max(...parts.map((p) => p.texture.height));
	const data = new Uint8Array(W * H * 4);
	for (const p of parts) {
		const { width: w, height: h, data: src } = p.texture;
		const mask = p.slots.reduce((m, s) => m | maskOf(s, model), 0);
		const px = (x: number, y: number, c: number) => src[(Math.min(y, h - 1) * w + Math.min(x, w - 1)) * 4 + c]!;
		for (let y = 0; y < H; y++)
			for (let x = 0; x < W; x++) {
				const u = Math.max((x + 0.5) * (w / W) - 0.5, 0), v = Math.max((y + 0.5) * (h / H) - 0.5, 0);
				const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
				for (let c = 0; c < 4; c++)
					if (mask & (1 << c))
						data[(y * W + x) * 4 + c] = Math.round((px(i, j, c) * (1 - fu) + px(i + 1, j, c) * fu) * (1 - fv) + (px(i, j + 1, c) * (1 - fu) + px(i + 1, j + 1, c) * fu) * fv);
			}
	}
	const first = parts[0]!.texture;
	const out: TextureData = {
		width: W,
		height: H,
		format: srgb ? 'rgba8unorm-srgb' : 'rgba8unorm',
		data,
		...(['wrapS', 'wrapT', 'magFilter', 'minFilter'] as const).reduce((o, k) => (first[k] ? { ...o, [k]: first[k] } : o), {}),
		...(parts.some((p) => p.texture.generateMipmaps || p.texture.mipmaps?.length) ? { generateMipmaps: true } : {}),
		...(parts.some((p) => (p.texture.anisotropy ?? 1) > 1) ? { anisotropy: Math.max(...parts.map((p) => p.texture.anisotropy ?? 1)) } : {}),
	};
	cache.set(key, out);
	return out;
}

