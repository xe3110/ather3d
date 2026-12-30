/** @internal An element of an XML file, by its name without the prefix. */
export interface Xml {
	readonly tag: string;
	readonly attrs: Readonly<Record<string, string>>;
	readonly children: Xml[];
	text: string;
	/** How much of the text around it comes before it. */
	readonly after: number;
}
const ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const TAG = /<(\/?)([^\s/>]+)((?:[^>"']|"[^"]*"|'[^']*')*)>/y;
const plain = (text: string): string => text.replace(/&(#x?)?(\w+);/g, (all, code: string | undefined, name: string) => (code ? String.fromCodePoint(parseInt(name, code === '#' ? 10 : 16)) : ENTITIES[name] ?? all));

/** @internal Reads what models need of XML, with no `DOMParser`, so it works in Node too. */
export function parseXML(source: string): Xml {
	const root: Xml = { tag: '', attrs: {}, children: [], text: '', after: 0 }, open = [root];
	for (let at = 0; at < source.length; ) {
		const start = source.indexOf('<', at), up = open.at(-1)!;
		if (start < 0) break;
		if (start > at) up.text += plain(source.slice(at, start));
		const until = (what: string): number => { const end = source.indexOf(what, start); return end < 0 ? source.length : end + what.length; };
		if (source.startsWith('<!--', start)) at = until('-->');
		else if (source.startsWith('<![CDATA[', start)) (at = until(']]>')), (up.text += source.slice(start + 9, at - 3));
		else if (source[start + 1] === '?' || source[start + 1] === '!') at = until('>');
		else {
			TAG.lastIndex = start;
			const [all, close, name, rest] = TAG.exec(source) ?? ['<'];
			at = start + all.length;
			if (close) open.length > 1 && open.pop();
			else if (name) {
				const attrs: Record<string, string> = {}, one: Xml = { tag: name.replace(/^.*:/, ''), attrs, children: [], text: '', after: up.text.length };
				for (const [, key, a, b] of rest!.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[key!.replace(/^.*:/, '')] = plain(a ?? b!);
				up.children.push(one);
				if (source[at - 2] !== '/') open.push(one);
			}
		}
	}
	return root;
}
/** @internal The first child of that name, or those down a path of them. */
export const child = (of: Xml | undefined, ...path: string[]): Xml | undefined => path.reduce((x: Xml | undefined, tag) => x?.children.find((c) => c.tag === tag), of);
/** @internal */
export const childrenOf = (of: Xml | undefined, ...tags: string[]): Xml[] => of?.children.filter((c) => tags.includes(c.tag)) ?? [];
/** @internal */
export const numbers = (text = ''): number[] => { const t = text.trim(); return t ? t.split(/\s+/).map(Number) : []; };
