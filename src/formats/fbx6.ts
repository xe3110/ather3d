// FBX files of version 6 (2006 to 2010), turned into what version 7 would have said. Loaded on demand; imports nothing
// at run time. Things have names here in place of numbers, meshes are inside the nodes that show them, pictures hang on
// nodes, and takes hold the motion.
import type { Entry, Value } from './fbx.ts';

const entry = (name: string, props: Value[], kids: Entry[] = []): Entry => ({ name, props, kids });
const kid = (of: Entry | undefined, name: string): Entry | undefined => of?.kids.find((k) => k.name === name);
const kidsOf = (of: Entry | undefined, name: string): Entry[] => of?.kids.filter((k) => k.name === name) ?? [];
const numbersOf = (of: Entry | undefined): number[] => { const p = of?.props ?? []; return typeof p[0] === 'object' ? Array.from(p[0]) : (p as number[]); };

export function fromVersion6(top: readonly Entry[]): Entry[] {
	const find = (name: string): Entry | undefined => top.find((e) => e.name === name), objects: Entry[] = [], links: Entry[] = [], link = (from: Value, to: Value, via?: string): void => void links.push(entry('C', [via ? 'OP' : 'OO', from, to, ...(via ? [via] : [])]));
	const settings = (of: Entry | undefined): Entry => entry('Properties70', [], kidsOf(kid(of, 'Properties60'), 'Property').map(({ props: [name, type, , ...values] }) => entry('P', [name!, type!, '', '', ...values])));
	const old = find('Objects')?.kids ?? [], shapes = new Map<Value, Map<string, string>>(), models = new Map<Value, Entry>(), kinds = new Map<Value, string>();
	for (const o of old) {
		const [id, type = ''] = o.props as [string, string?], own = o.kids.filter((k) => k.name !== 'Properties60');
		kinds.set(id, o.name);
		if (o.name !== 'Model') {
			objects.push(entry(o.name, [id, id, type], [...own, settings(o)]));
			continue;
		}
		models.set(id, o);
		objects.push(entry('Model', [id, id, type], [settings(o)]));
		if (kid(o, 'Vertices') || kid(o, 'Points')) {
			objects.push(entry('Geometry', [`${id}#g`, id, type === 'Nurb' ? 'NurbsSurface' : 'Mesh'], own.filter((k) => k.name !== 'Shape')));
			link(`${id}#g`, id);
			const all = kidsOf(o, 'Shape').filter((s) => kid(s, 'Indexes')), names = new Map<string, string>();
			if (all.length) objects.push(entry('Deformer', [`${id}#b`, id, 'BlendShape'])), link(`${id}#b`, `${id}#g`);
			for (const s of all) {
				const name = `${s.props[0]}`, at = `${id}#${name}`;
				objects.push(entry('Deformer', [at, name, 'BlendShapeChannel']), entry('Geometry', [`${at}#s`, name, 'Shape'], s.kids));
				link(at, `${id}#b`);
				link(`${at}#s`, at);
				names.set(name, at);
			}
			shapes.set(id, names);
		} else if (type === 'Light' || type === 'Camera') {
			objects.push(entry('NodeAttribute', [`${id}#a`, id, type], [settings(o)]));
			link(`${id}#a`, id);
		}
	}
	const scene = 'Scene', joined = kidsOf(find('Connections'), 'Connect').map(({ props: [, from, to] }) => [from!, to!] as const), looks = new Map<Value, Value[]>(), pictures = new Map<Value, Value[]>();
	for (const [from, to] of joined) {
		const kind = kinds.get(from), model = models.get(to);
		if (model && kind === 'Material') looks.set(to, [...(looks.get(to) ?? []), from]);
		if (model && kind === 'Texture') pictures.set(to, [...(pictures.get(to) ?? []), from]);
		else if (model && kind === 'Deformer') link(from, `${to}#g`);
		else link(from, `${to}`.split('\0')[0]!.replace(/^\w+::/, '') === scene && !model ? 0 : to);
	}
	// Which picture a material has shows only in which faces have both.
	const seen = new Set<string>();
	for (const [id, textures] of pictures) {
		let own = looks.get(id);
		if (!own) {
			own = [`${id}#m`];
			objects.push(entry('Material', [`${id}#m`, id, '']));
			link(own[0]!, id);
		}
		const m = models.get(id), of = numbersOf(kid(kid(m, 'LayerElementMaterial'), 'Materials')), which = numbersOf(kid(kid(m, 'LayerElementTexture'), 'TextureId'));
		const pairs = which.length ? Array.from({ length: Math.max(of.length, which.length) }, (_, f) => [of[of.length > 1 ? f : 0] ?? 0, which[which.length > 1 ? f : 0]!] as const) : textures.map((_, i) => [Math.min(i, own!.length - 1), i] as const);
		for (const [a, b] of pairs) {
			const look = own[a], picture = textures[b], key = `${String(look)} ${String(picture)}`;
			if (look && picture && !seen.has(key)) seen.add(key), link(picture, look, 'DiffuseColor');
		}
	}

	// Takes.
	/** A curve as version 7 has it. Keys are in one list: a time, a value, and letters and numbers for how it goes on. */
	const curveOf = (channel: Entry | undefined, id: string): boolean => {
		const list = kid(channel, 'Key')?.props ?? [], times: number[] = [], values: number[] = [], flags: number[] = [], slopes: number[] = [], auto: boolean[] = [];
		const letter = (x: Value | undefined): string => (typeof x === 'number' ? String.fromCharCode(x) : `${x as string}`);
		for (let i = 0; i + 2 < list.length; ) {
			const mode = letter(list[i + 2]);
			times.push(list[i] as number);
			values.push(list[i + 1] as number);
			i += 3;
			let [right, left] = [0, 0], free = false;
			if (mode === 'U') {
				const how = letter(list[i++]);
				let weights = 1;
				if (how === 's' || how === 'b') (right = list[i++] as number), (left = list[i++] as number);
				else if (how === 't') i += 3, (weights = 0), (free = true);
				else (free = true), (weights = how === 'p' ? 2 : 1);
				while (weights-- > 0) { const w = letter(list[i++]); i += w === 'a' ? 2 : w === 'l' || w === 'r' ? 1 : 0; }
				flags.push(8);
			} else if (mode === 'C') flags.push(letter(list[i++]) === 'n' ? 258 : 2);
			else flags.push(4);
			slopes.push(right, left, 0, 0);
			auto.push(free);
		}
		if (!times.length) return false;
		const slope = (i: number): number => { const [a, b] = [Math.max(0, i - 1), Math.min(times.length - 1, i + 1)]; return a === b ? 0 : ((values[b]! - values[a]!) * 46186158000) / (times[b]! - times[a]!); };
		auto.forEach((free, i) => { if (free) (slopes[i * 4] = slope(i)), (slopes[i * 4 + 1] = slope(i + 1 < times.length ? i + 1 : i)); });
		objects.push(entry('AnimationCurve', [id, '', ''], [entry('KeyTime', [times]), entry('KeyValueFloat', [values]), entry('KeyAttrFlags', [flags]), entry('KeyAttrDataFloat', [slopes]), entry('KeyAttrRefCount', [flags.map(() => 1)])]));
		return true;
	};
	kidsOf(find('Takes'), 'Take').forEach((take, t) => {
		const stack = `take${t}`, layer = `${stack}#l`;
		objects.push(entry('AnimationStack', [stack, take.props[0]!, '']), entry('AnimationLayer', [layer, '', '']));
		link(layer, stack);
		kidsOf(take, 'Model').forEach((m, k) => {
			const channel = (of: Entry | undefined, name: string): Entry | undefined => kidsOf(of, 'Channel').find((c) => c.props[0] === name), move = channel(m, 'Transform'), id = m.props[0]!;
			const node = (key: string, to: Value, via: string, curves: readonly (readonly [Entry | undefined, string])[]): void => {
				const own = `${stack}#${k}#${key}`, any = curves.filter(([c, part]) => curveOf(c, `${own}#${part}`));
				if (!any.length) return;
				objects.push(entry('AnimationCurveNode', [own, '', '']));
				link(own, layer);
				link(own, to, via);
				for (const [, part] of any) link(`${own}#${part}`, own, part);
			};
			for (const [key, via] of [['T', 'Lcl Translation'], ['R', 'Lcl Rotation'], ['S', 'Lcl Scaling']] as const) node(key, id, via, ['X', 'Y', 'Z'].map((axis) => [channel(channel(move, key), axis), `d|${axis}`] as const));
			for (const [name, to] of shapes.get(id) ?? []) node(name, to, 'DeformPercent', [[channel(m, name), 'd|DeformPercent']]);
		});
	});
	const global = old.find((o) => o.name === 'GlobalSettings') ?? find('GlobalSettings');
	return [...top.filter((e) => !['Objects', 'Connections', 'GlobalSettings'].includes(e.name)), entry('Objects', [], objects), entry('Connections', [], links), entry('GlobalSettings', [], [settings(global)])];
}
