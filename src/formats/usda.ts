// The text form of USD (.usda, and some .usd and .usdz files). Loaded on demand; imports nothing at run time.
import type { Prim, Refer } from './usd.ts';

/** Reads a layer; `resolve` turns the names it has for files into their places. */
export function readText(source: string, resolve: (name: string) => string): Prim {
	const words = /\s+|#.*|("""|''')([\s\S]*?)\1|"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|@@@([\s\S]*?)@@@|@([^@]*)@|<([^>]*)>|([^\s"'@<>()[\]{}=,;#]+)|([()[\]{}=,;])/y;
	interface Word { is: 'string' | 'file' | 'path' | 'word' | 'mark' | 'end'; text: string }
	const next = (): Word => {
		for (;;) {
			const m = words.exec(source);
			if (!m) return { is: 'end', text: '' };
			const string = m[2] ?? m[3] ?? m[4], file = m[5] ?? m[6];
			if (string !== undefined) return { is: 'string', text: string.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c)) };
			if (file !== undefined) return { is: 'file', text: file };
			if (m[7] !== undefined) return { is: 'path', text: m[7] };
			if (m[8]) return { is: 'word', text: m[8] };
			if (m[9]) return { is: 'mark', text: m[9] };
		}
	};
	let word = next();
	const take = (): Word => { const w = word; word = next(); return w; };
	const over = (): boolean => word.is === 'end';
	const mark = (text: string): boolean => word.is === 'mark' && word.text === text && !!take();
	const need = (text: string): void => { if (!mark(text)) throw new Error(`ather3d: the USD file has "${word.text}" where "${text}" belongs, on line ${source.slice(0, words.lastIndex).split('\n').length}`); };
	/** A value. Lists and tuples in one another come as one list of all that is in them, as geometry has them. */
	const value = (refer = false): unknown => {
		if (word.text === '[' || word.text === '(') {
			const out: unknown[] = [], stack: string[] = [];
			do {
				const w = take();
				if (w.is === 'mark') {
					if (w.text === '[' || w.text === '(') stack.push(w.text);
					else if (w.text === ']' || w.text === ')') stack.pop();
				} else if (w.is === 'end') break;
				else if (refer) out.push(referred(w));
				else out.push(single(w));
			} while (stack.length);
			return out;
		}
		if (word.text === '{' && word.is === 'mark') return dictionary();
		const w = take();
		return refer ? (w.text === 'None' ? [] : [referred(w)]) : single(w);
	};
	const single = ({ is, text }: Word): unknown => is === 'file' ? resolve(text) : is !== 'word' ? text : text === 'true' ? true : text === 'false' ? false : text === 'None' ? undefined : Number.isNaN(+text) ? (/^-?inf$/.test(text) ? (text[0] === '-' ? -Infinity : Infinity) : text === 'nan' ? NaN : text) : +text;
	const referred = (w: Word): Refer => {
		const out = { file: w.is === 'file' ? resolve(w.text) : '', path: w.is === 'path' ? w.text : '' };
		if (w.is === 'file' && word.is === 'path') out.path = take().text;
		// Its shift in time.
		if (!mark('(')) return out;
		const shift = { offset: 0, scale: 1 };
		while (!over() && !mark(')')) { const { text } = take(); if (mark('=')) { const v = value(); if (text === 'offset' || text === 'scale') shift[text] = v as number; } }
		return { ...out, ...shift };
	};
	const dictionary = (): Record<string, unknown> => {
		const out: Record<string, unknown> = {};
		need('{');
		while (!over() && !mark('}')) {
			let name = take().text;
			while (word.text !== '=' && !over()) name = mark('[') ? (need(']'), name) : take().text;
			need('=');
			out[name] = value();
			mark(',') || mark(';');
		}
		return out;
	};
	const samples = (): unknown => {
		const times: number[] = [], values: unknown[] = [];
		need('{');
		while (!over() && !mark('}')) {
			times.push(+take().text.replace(/:$/, ''));
			if (word.text === ':') take();
			values.push(value());
			mark(',');
		}
		return { times, values };
	};
	const EDIT = /^(prepend|append|add|delete|reorder)$/, NAMES: Readonly<Record<string, string>> = { variants: 'variantSelection', inherits: 'inheritPaths' };
	const about = (into: Record<string, unknown>): void => {
		if (!mark('(')) return;
		while (!over() && !mark(')')) {
			let { is, text } = take(), edit = '';
			if (is === 'word' && EDIT.test(text)) (edit = text), ({ is, text } = take());
			if (is === 'string' || is === 'mark') continue;
			need('=');
			const what = value(text === 'references' || text === 'payload' || text === 'subLayers'), name = NAMES[text] ?? text;
			if (edit === 'delete' || edit === 'reorder') continue;
			into[name] = text === 'inherits' ? [what].flat() : edit && Array.isArray(into[name]) ? (edit === 'prepend' ? [...(what as unknown[]), ...(into[name] as unknown[])] : [...(into[name] as unknown[]), ...[what].flat()]) : what;
		}
	};
	const empty = (): Prim => ({ fields: {}, props: new Map(), kids: new Map() });
	const body = (prim: Prim): void => {
		while (!over() && !mark('}')) {
			let { text } = take(), edit = '';
			if (text === ';') continue;
			if (text === 'def' || text === 'over' || text === 'class') {
				const kid = empty();
				kid.fields['specifier'] = ['def', 'over', 'class'].indexOf(text);
				if (word.is === 'word') kid.fields['typeName'] = take().text;
				const { text: name } = take();
				about(kid.fields);
				need('{');
				body(kid);
				prim.kids.set(name, kid);
			} else if (text === 'variantSet') {
				const set = take().text;
				need('=');
				need('{');
				while (!over() && !mark('}')) {
					const kid = empty(), name = take().text;
					about(kid.fields);
					need('{');
					body(kid);
					prim.kids.set(`{${set}=${name}}`, kid);
				}
			} else if (word.is === 'word' || word.text === '[') {
				while (/^(custom|uniform|varying|config)$/.test(text) || EDIT.test(text)) (edit = EDIT.test(text) ? text : edit), ({ text } = take());
				const type = text;
				if (mark('[')) need(']');
				const [name, kind] = take().text.split('.') as [string, string?];
				let prop = prim.props.get(name);
				if (!prop) prim.props.set(name, (prop = {}));
				if (type !== 'rel') prop['typeName'] = type;
				if (mark('=')) {
					const what = kind === 'timeSamples' ? samples() : value();
					// The real part comes first in text, and last in what everything else has.
					const turn = (q: unknown): unknown => (type.startsWith('quat') && Array.isArray(q) ? q.map((_, i) => q[i - (i % 4) + ((i + 1) % 4)] as number) : q);
					if (edit === 'delete' || edit === 'reorder') continue;
					if (kind === 'timeSamples') prop[kind] = { times: (what as { times: number[] }).times, values: (what as { values: unknown[] }).values.map(turn) };
					else prop[kind === 'connect' ? 'connectionPaths' : type === 'rel' ? 'targetPaths' : 'default'] = kind === 'connect' || type === 'rel' ? [what].flat().filter((p) => p) : turn(what);
				}
				about(prop);
			}
		}
	};
	const root = empty();
	about(root.fields);
	body(root);
	return root;
}
