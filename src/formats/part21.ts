// The text that STEP and IFC files are: numbered things, each of a type and with values, that point to one another.
/** @internal */
export interface Thing { readonly id: number; readonly type: string; readonly args: readonly Value[]; readonly parts?: Readonly<Record<string, readonly Value[]>> }
/** @internal A thing's number; a value with a type of its own; `.NAMED.` ones and text are strings. */
export type Value = undefined | number | string | Ref | Thing | readonly Value[];
/** @internal */
export class Ref { constructor(readonly id: number) {} }

/** @internal */
export interface Things {
	/** What a value points to. */
	readonly get: (value: Value) => Thing | undefined;
	/** All of these types, without looking further into them. */
	readonly all: (...types: string[]) => Thing[];
	/** The types there are. */
	readonly kinds: () => string[];
}
const NOTHING: readonly Value[] = [];
/** @internal */
export const list = (v: Value): readonly Value[] => (Array.isArray(v) ? v : NOTHING);
/** @internal */
export const num = (v: Value, otherwise = 0): number => (typeof v === 'number' ? v : v && typeof v === 'object' && 'type' in v ? num(v.args[0], otherwise) : otherwise);
/** @internal */
export const text = (v: Value): string => (typeof v === 'string' ? v : '');

const letters = (s: string): string => s.replace(/''/g, "'").replace(/\\X2\\([0-9A-F]*)\\X0\\/gi, (_, h: string) => (h.match(/.{4}/g) ?? []).map((c) => String.fromCharCode(parseInt(c, 16))).join('')).replace(/\\X\\([0-9A-F]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))).replace(/\\S\\(.)/g, (_, c: string) => String.fromCharCode(c.charCodeAt(0) + 128));

/** @internal Types are told as STEP and IFC share them: without `_`, and without `IFC` before them. */
export function readThings(file: Uint8Array): Things {
	const s = new TextDecoder().decode(file), where = new Map<number, number>(), types = new Map<string, number[]>(), made = new Map<number, Thing>();
	const plain = (t: string): string => t.toUpperCase().replace(/^IFC|_/g, '');
	// Only where each begins, as most are never asked for.
	const names = new Map<string, number[]>();
	for (const m of s.matchAll(/#(\d+)\s*=\s*([A-Za-z_0-9]*)/g)) {
		const id = +m[1]!, type = m[2]!;
		where.set(id, m.index + m[0].length - type.length);
		let ids = names.get(type);
		if (!ids) { const key = plain(type); types.set(key, (ids = types.get(key) ?? [])), names.set(type, ids); }
		ids.push(id);
	}
	let at = 0;
	const word = /[A-Za-z_0-9]*/y, number = /[-+0-9.Ee]+/y, blank = /(?:\s+|\/\*[^]*?\*\/)*/y, match = (r: RegExp): string => { r.lastIndex = at; const found = r.exec(s)?.[0] ?? ''; at += found.length; return found; };
	const values = (): Value[] => {
		const out: Value[] = [];
		for (match(blank), at++; ; ) {
			match(blank);
			const c = s[at];
			if (c === ')' || c === undefined || c === ';') { at++; return out; }
			if (c === ',') at++;
			else if (c === '#') at++, out.push(new Ref(+match(word)));
			else if (c === '(') out.push(values());
			else if (c === "'") {
				const from = ++at;
				while (at < s.length && (s[at] !== "'" || s[at + 1] === "'")) at += s[at] === "'" ? 2 : 1;
				out.push(letters(s.slice(from, at++)));
			} else if (c === '$' || c === '*') at++, out.push(undefined);
			else if (c === '.' && !/\d/.test(s[at + 1]!)) { const to = s.indexOf('.', at + 1) + 1; out.push(s.slice(at, to)); at = to; }
			else if (c === '"') { const to = s.indexOf('"', at + 1) + 1; out.push(s.slice(at, to)); at = to; }
			else if (/[-+.\d]/.test(c)) out.push(+match(number));
			else { const type = match(word); if (!type) at++; else out.push({ id: 0, type: plain(type), args: values() }); }
		}
	};
	const get = (v: Value): Thing | undefined => {
		if (!(v instanceof Ref)) return v && typeof v === 'object' && 'type' in v ? v : undefined;
		let thing = made.get(v.id);
		const from = where.get(v.id);
		if (thing || from === undefined) return thing;
		at = from;
		const type = plain(match(word));
		if (type) thing = { id: v.id, type, args: values() };
		else {
			// One that is of several types at once.
			const parts: Record<string, readonly Value[]> = {};
			for (match(blank), at++; match(blank), s[at] !== ')' && at < s.length; ) { const part = plain(match(word)); if (!part) break; parts[part] = values(); }
			thing = { id: v.id, type: '', args: NOTHING, parts };
		}
		made.set(v.id, thing);
		return thing;
	};
	return { get, kinds: () => [...types.keys()], all: (...wanted) => wanted.flatMap((t) => types.get(t) ?? []).map((id) => get(new Ref(id))!) };
}
