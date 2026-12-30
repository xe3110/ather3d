// Surfaces of LightWave 2018 and later, which nodes make. Loaded on demand; imports nothing.
import type { GeometryData } from '../core/index.ts';
import type { Field, NodeSource } from './lwo-nodes.ts';
import type { Placing } from './lwo-place.ts';
import type { MapKey, ModelMap, ModelMaterial } from './load.ts';

interface Part { readonly id: string; readonly at: number; readonly end: number; readonly parts: Part[] }
/** @internal */
export interface NodeLook { readonly look: ModelMaterial; readonly angle: number; readonly uv: string | Placing | undefined; readonly colors: undefined; /** Makes it for one thing, when it depends on where a spot is. */ readonly bake?: ((g: GeometryData, pivot: readonly number[]) => Promise<{ look: ModelMaterial; geometry: GeometryData }>) | undefined }

/** @internal What each surface looks like, by its name. `forms`: where the pictures and surfaces are. */
export async function nodeLooks(file: Uint8Array, forms: readonly (readonly [at: number, end: number])[], string: (at: number) => [string, number], linear: (c: number) => number, pathOf: (path: string) => string, thrown: (how: number) => boolean, warn: (message: string) => void): Promise<Map<string, NodeLook>> {
	const v = new DataView(file.buffer, file.byteOffset, file.byteLength), id = (at: number): string => String.fromCharCode(...file.subarray(at, at + 4));
	const read = (at: number, end: number): Part[] => {
		const out: Part[] = [];
		while (at + 8 <= end) {
			const size = v.getUint32(at + 4), from = at + 8, stop = Math.min(end, from + size);
			out.push(id(at) === 'FORM' ? { id: id(from), at: from + 4, end: stop, parts: read(from + 4, stop) } : { id: id(at), at: from, end: stop, parts: [] });
			at = from + size + (size & 1);
		}
		return out;
	};
	/** The part that a way leads to, whatever is between its steps. */
	const find = (part: Part | undefined, ...way: string[]): Part | undefined => way.reduce<Part | undefined>((at, next) => { const todo = at ? [...at.parts] : []; for (let p = todo.shift(); p; p = todo.shift()) { if (p.id === next) return p; todo.push(...p.parts); } return undefined; }, part);
	const text = (part: Part | undefined): string | undefined => part && string(part.at)[0], whole = (part: Part | undefined): number | undefined => part && (part.end - part.at < 4 ? v.getUint16(part.at) : v.getUint32(part.at));
	const looks = new Map<string, NodeLook>(), pictures = new Map<number, string>(), still = (clip: Part | undefined): string | undefined => { const path = text(find(clip, 'STIL', '    ')); return path === undefined ? undefined : pathOf(path); };
	for (const [at, end] of forms) {
		const form: Part = { id: id(at), at: at + 4, end, parts: read(at + 4, end) }, [first] = form.parts;
		if (!first) continue;
		if (form.id === 'CLIP') { const path = still(form); if (path) pictures.set(v.getUint32(first.at), path); continue; }
		const name = string(first.at)[0], links = new Map<string, string>(), outputs = new Map<string, string>(), nodes = new Map<string, Part>();
		let uv: string | Placing | undefined, link = ['', ''];
		for (const tag of find(form, 'NNDS')?.parts ?? []) if (tag.id === 'NTAG') nodes.set(text(find(tag, 'NNME')) ?? '', tag);
		// What goes into each node's inputs: the node, the input, and the node it comes from, one after another.
		for (const part of find(form, 'NCON')?.parts ?? []) {
			if (part.id === 'INME') link = [text(part)!, ''];
			else if (part.id === 'IINM') link[1] = text(part)!;
			else if (part.id === 'IINN') links.set(link.join('\n'), text(part)!);
			else if (part.id === 'IONM') outputs.set(link.join('\n'), text(part)!);
		}
		/** The nodes that lead to an input, the nearest first. */
		const before = (to: string, input?: string): string[] => { const out = [...links].flatMap(([key, from]) => (input === undefined ? key.startsWith(`${to}\n`) : key === `${to}\n${input}`) ? [from] : []); for (const name of out) for (const [key, from] of links) if (key.startsWith(`${name}\n`) && !out.includes(from)) out.push(from); return out; };
		const kindOf = (name: string): string => text(find(nodes.get(name), 'NRNM')) ?? '', isMix = (name: string): boolean => /mix|switch|add|layer/i.test(kindOf(name)), isMaterial = (name: string): boolean => !!find(nodes.get(name), 'ADAT') && /BSDF|Standard|Material/i.test(kindOf(name)) && !isMix(name);
		const isPlain = (name: string): boolean => /^(color|scalar|constant|vector|integer)\b/i.test(kindOf(name));
		// Nodes between others are worked out by a module of their own.
		const graph = [...nodes.keys()].some((n) => isMix(n) || !(isPlain(n) || isMaterial(n) || /^(Surface|Input|Image|NormalMap)$/.test(kindOf(n)))) ? await import('./lwo-nodes.ts') : undefined, textures = graph && [...nodes.keys()].some((n) => /noise|fbm|fractal|terrain|value|turbul|smoky|rust|cyclone|hurricane|coriolis|water|ripple|dent|crumple|pebble|cell|glass|crust|vein|ridge|wood|marble|honeycomb|parquet|brick|grid|checker/i.test(kindOf(n))) ? await import('./lwo-textures.ts') : undefined;
		const entriesOf = (node: string): Map<string, Part> => new Map(find(nodes.get(node), 'ADAT')?.parts.map((e) => [text(find(e, 'NAME')) ?? '', e])), valueOf = (entry: Part | undefined): number[] | undefined => { const o = find(entry, 'VALU', 'VALU', '    '); return o && Array.from({ length: Math.min(3, v.getUint32(o.at), (o.end - o.at - 4) >> 3) }, (_, i) => v.getFloat64(o.at + 4 + i * 8)); };
		const floatsOf = (part: Part | undefined): number[] | undefined => { const p = find(part, 'VPVL', '    '); return p && Array.from({ length: Math.min(3, (p.end - p.at) >> 2) }, (_, i) => v.getFloat32(p.at + i * 4)); };
		/** A picture, if it lies as the others of the surface do. */
		const placed = (at: Part, from: Part | undefined, layer: Part | undefined, path: string): ModelMap | undefined => {
			const data = from ? find(from, 'NDTA') : find(layer, 'IMAP'), part = (id: string): Part | undefined => find(data, id) ?? find(layer, id), number = (id: string): number => { const p = part(id); return p ? (from ? whole(p)! : v.getUint16(p.at)) : 0; };
			const floats = (id: string, or: number, n = 3): number[] => { const p = find(part(id), 'VPVL', '    ') ?? find(part(id), '    '); return Array.from({ length: n }, (_, i) => (p && p.at + i * 4 + 4 <= p.end ? v.getFloat32(p.at + i * 4) : or)); };
			// 5: by UVs.
			const how = number(from ? 'IMAP' : 'PROJ');
			if (!thrown(how)) return undefined;
			const [axis, center, size, turn, wide, high, wrap] = from ? ['IAXS', 'IPOS', 'ISCL', 'IROT', 'IUTD', 'IVTD', 'IUTL'] as const : ['AXIS', 'CNTR', 'SIZE', 'ROTA', 'WRPW', 'WRPH', 'WRAP'] as const;
			const way = how === 4 ? { how, axis: 0, center: [0, 0, 0], size: [1, 1, 1], turn: [0, 0, 0], times: [1, 1] } : how === 5 ? text(find(at, from ? 'IUVI' : 'VMAP')) : { how, axis: number(axis), center: floats(center, 0), size: floats(size, 1), turn: floats(turn, 0), times: [...floats(wide, 1, 1), ...floats(high, 1, 1)] }, edge = part(wrap) ? number(wrap) : 1;
			if (JSON.stringify((uv ??= way)) !== JSON.stringify(way)) return void warn('LightWave surfaces with pictures placed in several ways have only those placed as the first');
			return { file: path, clamp: (edge === 0 || edge === 3) && how !== 1 && how !== 2 };
		};
		const own = (node: string, input: RegExp, i: number, n: number): number[] | undefined => {
			// By its name; or in the order of the inputs, when there are as many.
			const [name, entry] = [...entriesOf(node)].find(([name]) => input.test(name)) ?? [], all = find(nodes.get(node), 'NDTA')?.parts.filter((p) => find(p, 'VPVL')) ?? [], c = name === undefined ? floatsOf(n === 1 || all.length === n ? all[i] : undefined) : valueOf(entry)?.map((x, _, l) => (l.length > 1 && !/scale|position|rotation|center|axis|vector/i.test(name) ? linear(x) : x));
			return c && [c[0]!, c[1] ?? c[0]!, c[2] ?? c[0]!, 1];
		};
		const source: NodeSource = {
			kind: kindOf, own, warn, ...(textures ? { texture: textures.textureOf } : {}),
			link(node, input) { for (const [key, from] of links) { const [to, name] = key.split('\n'); if (to === node && input.test(name!)) return [from, outputs.get(key) ?? '']; } return undefined; },
			picture(node) { const part = nodes.get(node)!, path = still(find(part, 'IIMG')); return path === undefined ? undefined : placed(part, part, undefined, path); },
		};
		const look = (own: string): Pick<ModelMaterial, 'data' | 'maps' | 'physical'> => {
			const data: Record<string, unknown> = {}, maps: Partial<Record<MapKey, ModelMap>> = {}, values = find(nodes.get(own), 'ADAT'), entries = entriesOf(own), fixed = new Map<string, number[]>();
			let physical = false;
			const numbers = (key: string): number[] | undefined => {
				// Nodes that are only a color or a number.
				const plain = before(own, key).find(isPlain);
				return floatsOf(find(nodes.get(plain ?? ''), 'NDTA')) ?? valueOf(entries.get(key));
			};
			const one = (key: string, or = 0): number => { worked(key); return fixed.get(key)?.[0] ?? numbers(key)?.[0] ?? or; }, color = (key: string): number[] => fixed.get(key) ?? (numbers(key) ?? [0.8, 0.8, 0.8]).map(linear);
			/** What the nodes before an input make of theirs, if there are any that do. */
			const worked = (key: string): Field | undefined => {
				const from = links.get(`${own}\n${key}`);
				if (!graph || from === undefined || isPlain(from) || /^(Image|NormalMap)$/.test(kindOf(from))) return undefined;
				const field = graph.fieldOf(from, outputs.get(`${own}\n${key}`) ?? '', source);
				if (field && !graph.varies(field)) fixed.set(key, field.at(() => []).slice(0, 3));
				return field;
			};
			/** The picture for an input: of a node, or of its own. */
			const picture = (slot: MapKey, key: string): Part | undefined => {
				const field = worked(key);
				if (field) { if (graph!.varies(field)) maps[slot] = graph!.paint(field, slot, kindOf(links.get(`${own}\n${key}`)!)); return undefined; }
				const [next, ...more] = before(own, key), shown = [next, ...more].find((n) => find(nodes.get(n ?? ''), 'IIMG')), from = nodes.get(shown ?? next ?? ''), layer = find(entries.get(key), 'TXTR', 'BLOK'), at = from ?? (whole(find(layer, 'IMAP', 'ENAB')) ? layer : undefined);
				if (!at) return undefined;
				const path = from ? still(find(from, 'IIMG')) : pictures.get(whole(find(layer, 'IMAG')) ?? -1);
				if (from && (path === undefined ? !isPlain(next!) : shown !== next)) warn(`the ${kindOf(next!)} that makes the ${key} of a LightWave surface is left out${path === undefined ? '' : ': the picture before it is shown as it is'}`);
				if (path === undefined) return undefined;
				const map = placed(at, from, layer, path);
				if (map) maps[slot] = map;
				return map && at;
			};
			const add = (key: string, value: unknown): void => void ((data[key] = value), (physical = true));
			picture('baseColorTexture', 'Color');
			const painted = !!maps.baseColorTexture, base = painted ? [1, 1, 1] : color('Color'), clear = one('Transparency');
			picture('bumpTexture', 'Bump');
			const bent = picture('normalTexture', 'Normal'), amount = find(bent, 'IBMP', 'VPVL', '    ');
			if (amount && v.getFloat32(amount.at) !== 1) data['normalScale'] = v.getFloat32(amount.at);
			if (maps.bumpTexture) data['bumpScale'] = one('Bump Height', 1) * 0.1;
			if (entries.has('Roughness')) {
				picture('roughnessTexture', 'Roughness'), picture('metalnessTexture', 'Metallic'), picture('emissiveTexture', 'Luminous Color');
				data['roughness'] = maps.roughnessTexture ? 1 : one('Roughness');
				data['metallic'] = maps.metalnessTexture ? 1 : one('Metallic');
				const glow = one('Luminous'), shine = one('Specular', 0.5) * 2;
				if (maps.emissiveTexture || glow) data['emissiveFactor'] = (maps.emissiveTexture ? [1, 1, 1] : color('Luminous Color')).map((c) => c * glow);
				if (shine !== 1) add('specularFactor', shine);
				if (one('Clearcoat')) add('clearcoat', one('Clearcoat')), add('clearcoatRoughness', 1 - one('Clearcoat Gloss', 1));
				if (one('Sheen')) add('sheen', one('Sheen')), add('sheenColor', color('Color').map((c) => 1 + (c - 1) * one('Sheen Tint')));
			} else if (values) {
				const glow = one('Luminosity'), diffuse = one('Diffuse', 1);
				data['roughness'] = Math.sqrt(2 / (2 ** (one('Glossiness', 0.4) * 10 + 2) + 2));
				picture('emissiveTexture', 'Luminosity');
				if (maps.emissiveTexture || glow) data['emissiveFactor'] = maps.emissiveTexture ? [1, 1, 1] : base.map((c) => c * glow);
				base.forEach((c, k) => (base[k] = painted ? c : c * diffuse));
			} else warn(`the LightWave surface ${name} has no material that can be read: it is gray`);
			data['baseColor'] = [...base, 1 - clear];
			if (clear) data['alphaMode'] = 'blend';
			return { data, maps, ...(physical ? { physical } : {}) };
		};
		const chosen = links.get('Surface\nMaterial') ?? '';
		/** A material, or what is made of several. */
		const lookOf = (node: string, depth = 0): Pick<ModelMaterial, 'data' | 'maps' | 'physical'> => {
			if (find(nodes.get(node), 'ADAT') && !isMix(node)) return look(node);
			const kids = [...links].flatMap(([key, from]): [string, string][] => { const [to, input] = key.split('\n'); return to === node && (isMaterial(from) || (isMix(from) && before(from).some(isMaterial))) ? [[input!, from]] : []; }).sort(([a], [b]) => (a < b ? -1 : 1)), kind = kindOf(node);
			if (graph && kids.length === 2 && depth < 16) {
				const adds = /add|layer/i.test(kind), way = /^(alpha|opacity|mix|switch|blend|amount)/i, from = source.link(node, way), value = own(node, way, 0, 1), by = adds ? undefined : from ? graph.fieldOf(...from, source) : value && graph.still(value);
				if (adds || by) return graph.mixLooks(lookOf(kids[0]![1], depth + 1), lookOf(kids[1]![1], depth + 1), by);
			}
			const first = [...kids.map(([, from]) => from), ...before(node), ...nodes.keys()].find(isMaterial);
			if (first !== undefined && nodes.has(node)) warn(`the ${kind} of a LightWave surface is left out: it looks like the first of its materials`);
			return look(first ?? '');
		};
		const made = lookOf(chosen), data = { ...made.data } as Record<string, unknown>;
		const smooth = form.parts.find((p) => p.id === 'SMAN'), sides = form.parts.find((p) => p.id === 'SIDE');
		if (sides && whole(sides) === 3) data['doubleSided'] = true;
		const all: ModelMaterial = { ...made, name, data };
		looks.set(name, { look: all, ...(graph?.isSolid(all) ? { bake: (g, pivot) => graph.bakeLook(all, g, pivot) } : {}), angle: smooth ? v.getFloat32(smooth.at) : 0, uv, colors: undefined });
	}
	return looks;
}
