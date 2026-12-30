// The compact form of USD (.usdc, and most .usdz and .usd files). Loaded on demand; imports nothing at run time.
import type { Prim, Refer, Samples } from './usd.ts';

/** LZ4, in one block or in several of up to 64 KB each. */
const unpack = (src: Uint8Array, size: number): Uint8Array => {
	const out = new Uint8Array(size), v = new DataView(src.buffer, src.byteOffset, src.byteLength), count = src[0]!;
	let o = 0;
	const block = (i: number, end: number): void => {
		while (i < end) {
			const token = src[i++]!;
			let n = token >> 4, m = token & 15;
			if (n === 15) for (let more = 255; more === 255; n += more) more = src[i++]!;
			out.set(src.subarray(i, i + n), o);
			i += n;
			o += n;
			if (i >= end) break;
			let from = o - (src[i]! | (src[i + 1]! << 8));
			i += 2;
			if (m === 15) for (let more = 255; more === 255; m += more) more = src[i++]!;
			// The copy may run into what it writes.
			for (const stop = o + m + 4; o < stop; ) out[o++] = out[from++]!;
		}
	};
	if (!count) block(1, src.length);
	for (let k = 0, at = 1 + count * 4; k < count; k++) block(at, (at += v.getUint32(1 + k * 4, true)));
	return out;
};
const half = (h: number): number => {
	const e = (h >> 10) & 31, f = h & 1023, s = h & 0x8000 ? -1 : 1;
	return e === 31 ? (f ? NaN : s * Infinity) : s * (e ? 2 ** (e - 15) * (1 + f / 1024) : (2 ** -14 * f) / 1024);
};
/** Types made of numbers, by their number in the file: how many, and what each is. */
const NUMBERS: Readonly<Record<number, readonly [count: number, kind: 'b' | 'i' | 'u' | 'l' | 'h' | 'f' | 'd']>> = {
	1: [1, 'b'], 2: [1, 'b'], 3: [1, 'i'], 4: [1, 'u'], 5: [1, 'l'], 6: [1, 'l'], 7: [1, 'h'], 8: [1, 'f'], 9: [1, 'd'], 13: [4, 'd'], 14: [9, 'd'], 15: [16, 'd'], 16: [4, 'd'], 17: [4, 'f'], 18: [4, 'h'],
	19: [2, 'd'], 20: [2, 'f'], 21: [2, 'h'], 22: [2, 'i'], 23: [3, 'd'], 24: [3, 'f'], 25: [3, 'h'], 26: [3, 'i'], 27: [4, 'd'], 28: [4, 'f'], 29: [4, 'h'], 30: [4, 'i'], 56: [1, 'd'],
};
const BYTES = { b: 1, h: 2, i: 4, u: 4, f: 4, d: 8, l: 8 } as const;

/** Reads a layer; `resolve` turns the names it has for files into their places. */
export function readBinary(file: Uint8Array, resolve: (name: string) => string): Prim {
	const v = new DataView(file.buffer, file.byteOffset, file.byteLength), text = new TextDecoder(), minor = file[9]!;
	if (file[8]! === 0 && minor < 4) throw new Error(`ather3d: this USD file is of the old version 0.${minor}; save it anew`);
	let at = 0;
	const u32 = (): number => v.getUint32((at += 4) - 4, true), u64 = (): number => Number(v.getBigInt64((at += 8) - 8, true)), bytes = (n: number): Uint8Array => file.subarray(at, (at += n));
	const list = <T>(n: number, one: () => T): T[] => Array.from({ length: n }, one);
	/** Whole numbers, each as its step from the one before: the usual step, or one of 1, 2 or 4 bytes. */
	const ints = (n: number): Int32Array => {
		const packed = bytes(u64()), codes = 4, out = new Int32Array(n);
		if (!n) return out;
		const data = unpack(packed, 4 + ((n * 2 + 7) >> 3) + n * 4), d = new DataView(data.buffer), usual = d.getInt32(0, true);
		for (let i = 0, o = codes + ((n * 2 + 7) >> 3), last = 0; i < n; i++) {
			const code = (data[codes + (i >> 2)]! >> ((i & 3) * 2)) & 3;
			last = out[i] = last + (code === 0 ? usual : code === 1 ? d.getInt8(o) : code === 2 ? d.getInt16(o, true) : d.getInt32(o, true));
			o += code === 3 ? 4 : code;
		}
		return out;
	};
	at = 16;
	at = u64();
	const sections = new Map(list(u64(), () => [text.decode(bytes(16)).split('\0')[0]!, [u64(), u64()][0]!] as const));
	const go = (name: string): number => { at = sections.get(name) ?? 0; return at ? u64() : 0; };
	const tokenCount = go('TOKENS'), whole = u64(), tokens = tokenCount ? text.decode(unpack(bytes(u64()), whole)).split('\0') : [];
	const strings = list(go('STRINGS'), u32), fieldCount = go('FIELDS'), names = ints(fieldCount), reps = unpack(bytes(u64()), fieldCount * 8), rep = new DataView(reps.buffer);
	const sets = ints(go('FIELDSETS')), paths: string[] = [];
	go('PATHS');
	const pathCount = u64(), ids = ints(pathCount), words = ints(pathCount), jumps = ints(pathCount);
	for (const todo: [number, string][] = [[0, '']]; todo.length; ) {
		let [i, parent] = todo.pop()!;
		for (; i < pathCount; i++) {
			const word = words[i]!, name = tokens[Math.abs(word)]!, path = !parent ? '/' : word < 0 ? `${parent}.${name}` : `${parent === '/' ? '' : parent}/${name}`, jump = jumps[i]!;
			paths[ids[i]!] = path;
			// Above 0: children come next, and a sibling that far on. -1: children only. 0: a sibling next. -2: neither.
			if (jump > 0) todo.push([i + jump, parent]);
			if (jump > 0 || jump === -1) parent = path;
			else if (jump === -2) break;
			else parent ||= path;
		}
	}
	const string = (): string => tokens[strings[u32()]!]!, path = (): string => paths[u32()]!;
	const number = (kind: keyof typeof BYTES): number => {
		const o = at;
		at += BYTES[kind];
		return kind === 'f' ? v.getFloat32(o, true) : kind === 'd' ? v.getFloat64(o, true) : kind === 'h' ? half(v.getUint16(o, true)) : kind === 'i' ? v.getInt32(o, true) : kind === 'u' ? v.getUint32(o, true) : kind === 'b' ? file[o]! : Number(v.getBigInt64(o, true));
	};
	/** What a list is edited to: what is put in it, in order, but for what is taken out. */
	const edited = <T>(one: () => T): T[] => {
		const how = file[at++]!;
		// Explicit, added, put before, put after, deleted, put in order.
		const [set = [], more = [], before = [], after = []] = [2, 4, 32, 64, 8, 16].map((bit) => (how & bit ? list(u64(), one) : undefined));
		return [...before, ...set, ...more, ...after];
	};
	const dictionary = (): Record<string, unknown> => Object.fromEntries(list(u64(), () => {
		const key = string();
		// The value is some way on, past what it holds, and the next entry after it.
		at += v.getInt32(at, true);
		return [key, read(u32(), u32())];
	}));
	const refer = (payload: boolean): Refer => {
		const name = string(), to = path();
		const [offset, scale] = !payload || minor >= 8 ? [number('d'), number('d')] : [0, 1];
		if (!payload) dictionary();
		return { file: name && resolve(name), path: to, offset, scale };
	};
	const read = (low: number, high: number): unknown => {
		const back = at, out = value(high >>> 16 & 255, low + (high & 0xffff) * 2 ** 32, !!(high >>> 31), !!(high & 0x40000000), !!(high & 0x20000000), low);
		at = back;
		return out;
	};
	const value = (type: number, where: number, array: boolean, inside: boolean, packed: boolean, low: number): unknown => {
		const n = NUMBERS[type];
		if (inside) {
			if (type === 10) return tokens[strings[low]!];
			if (type === 11) return tokens[low];
			if (type === 12) return resolve(tokens[low]!);
			if (!n || (n[0] === 1 && 'biul'.includes(n[1]))) return type === 1 ? !!low : type === 3 || type === 5 ? low | 0 : low;
			const four = new DataView(new ArrayBuffer(4));
			four.setUint32(0, low, true);
			if (n[0] === 1) return type === 7 ? half(low & 65535) : four.getFloat32(0, true);
			// Small whole numbers, a byte each; of a matrix, those down the middle.
			const side = Math.sqrt(n[0]), matrix = type >= 13 && type <= 15;
			return list(n[0], () => 0).map((_, i) => (matrix ? (i % (side + 1) ? 0 : four.getInt8(i / (side + 1))) : four.getInt8(i)));
		}
		at = where;
		if (array) {
			// An empty one is nowhere.
			const count = where ? (minor < 7 ? u32() : u64()) : 0;
			if (!n) return list(count, type === 10 ? string : type === 12 ? () => resolve(tokens[u32()]!) : () => tokens[u32()]!);
			if (packed && n[0] === 1 && count) {
				if (n[1] === 'i' || n[1] === 'u') return ints(count);
				if (n[1] === 'l') throw new Error('ather3d: this USD file has long numbers packed in a way that can\'t be read');
				// As whole numbers, or as places in a table.
				if (file[at++] === 105) return Float64Array.from(ints(count));
				const table = list(u32(), () => number(n[1]));
				return Float64Array.from(ints(count), (i) => table[i]!);
			}
			const total = count * (n?.[0] ?? 1), start = (at + file.byteOffset) % 4;
			if (n[1] === 'f' && !start) return new Float32Array(file.buffer, file.byteOffset + at, total);
			const out = n[1] === 'f' ? new Float32Array(total) : new Float64Array(total);
			for (let i = 0; i < total; i++) out[i] = number(n[1]);
			return out;
		}
		if (n) return n[0] === 1 ? number(n[1]) : list(n[0], () => number(n[1]));
		if (type === 46) {
			const far = (): number => (at += v.getInt32(at, true));
			far();
			const times = read(u32(), u32()) as ArrayLike<number>;
			far();
			const count = u64(), each = list(count, () => [u32(), u32()] as const);
			return { times: Array.from(times), values: each.map(([a, b]) => read(a, b)) } satisfies Samples;
		}
		if (type === 31) return dictionary();
		if (type === 32) return edited(() => tokens[u32()]!);
		if (type === 33) return edited(string);
		if (type === 34) return edited(path);
		if (type === 35) return edited(() => refer(false));
		if (type === 55) return edited(() => refer(true));
		if (type === 47) return [refer(true)];
		if (type === 40) return list(u64(), path);
		if (type === 41) return list(u64(), () => tokens[u32()]!);
		if (type === 48) return list(u64(), () => number('d'));
		if (type === 50) return list(u64(), string);
		if (type === 49) return list(u64(), () => [number('d'), number('d')]);
		if (type === 45) return Object.fromEntries(list(u64(), () => [string(), string()]));
		return undefined;
	};
	const specs = go('SPECS'), of = ints(specs), fields = ints(specs), root: Prim = { fields: {}, props: new Map(), kids: new Map() }, prims = new Map([['/', root]]);
	const primAt = (path: string): Prim => {
		let prim = prims.get(path);
		if (prim) return prim;
		// A variant's name has no slash before what is in it, but the file gives one.
		const cut = path.lastIndexOf('/');
		prims.set(path, (prim = { fields: {}, props: new Map(), kids: new Map() }));
		primAt(path.slice(0, cut) || '/').kids.set(path.slice(cut + 1), prim);
		return prim;
	};
	for (let i = 0; i < specs; i++) {
		const path = paths[of[i]!]!, dot = path.indexOf('.', path.lastIndexOf('/')), into: Record<string, unknown> = {};
		for (let k = fields[i]!; sets[k]! >= 0 && k < sets.length; k++) into[tokens[names[sets[k]!]!]!] = read(rep.getUint32(sets[k]! * 8, true), rep.getUint32(sets[k]! * 8 + 4, true));
		if (into['subLayers']) into['subLayers'] = (into['subLayers'] as string[]).map((name, i): Refer => ({ file: resolve(name), path: '', offset: (into['subLayerOffsets'] as number[][] | undefined)?.[i]?.[0] ?? 0, scale: (into['subLayerOffsets'] as number[][] | undefined)?.[i]?.[1] ?? 1 }));
		// Variants may have dots in their names.
		if (dot < 0 || path[path.lastIndexOf('/') + 1] === '{') Object.assign(primAt(path).fields, into);
		else if (!path.includes('[')) primAt(path.slice(0, dot)).props.set(path.slice(dot + 1), into);
	}
	return root;
}
