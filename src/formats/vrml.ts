// VRML 2 (.wrl), the web's first 3D, which CAD programs still save; and X3D, its heir, as text and as XML.
import type { ModelReader } from './load.ts';
import { sceneOf, type Field, type Route, type Thing } from './vrml-scene.ts';
import { childrenOf, parseXML, type Xml } from './xml.ts';

const latin = (file: Uint8Array): string => new TextDecoder().decode(file);

/** VRML 2 and X3D's own text form (`.wrl`, `.x3dv`), for `loadModel()`: shapes, materials, pictures, lights, viewpoints, prototypes, and what interpolators move. */
export const vrml: ModelReader = (file, { warn }) => {
	const text = latin(file);
	if (!/^\uFEFF?\s*#(VRML V2|X3D V)/.test(text)) throw new Error(`ather3d: this is not a VRML 2 file${/^\s*#VRML V1/.test(text) ? ', but of version 1, which can\'t be read' : ''}`);
	const words = Array.from(text.matchAll(/#[^\n\r]*|"((?:[^"\\]|\\[\s\S])*)"|[{}[\]]|[^\s,{}[\]"#]+/g)).filter(([all]) => all[0] !== '#').map(([all, string]) => (string === undefined ? all : `"${string.replace(/\\(.)/g, '$1')}`));
	let at = 0;
	interface Kind { readonly from: number; readonly fields: Record<string, Field> }
	const names = new Map<string, Thing>(), kinds = new Map<string, Kind>(), routes: Route[] = [];
	/** Past a `{` or `[`, to after the one that ends it. */
	const skip = (): void => { let open = 0; do { const w = words[at++]; if (w === '{' || w === '[') open++; else if (w === '}' || w === ']') open--; } while (open && at < words.length); };
	const isNumber = (w: string | undefined): boolean => w !== undefined && /^[-+.\d]/.test(w) && !Number.isNaN(+w);
	const value = (own?: Record<string, Field>): Field => {
		const w = words[at];
		if (w === '[') {
			const out: (Field[number])[] = [];
			at++;
			while (at < words.length && words[at] !== ']') out.push(...value(own));
			at++;
			return out;
		}
		if (isNumber(w)) { const out: number[] = []; while (isNumber(words[at])) out.push(+words[at++]!); return out; }
		if (w?.startsWith('"')) return at++, [w.slice(1)];
		if (w === 'TRUE' || w === 'FALSE' || w === 'true' || w === 'false') return at++, [/^t/i.test(w)];
		if (w === 'NULL') return at++, [];
		if (w === 'IS') return (at += 2), own?.[words[at - 1]!] ?? [];
		const node = thing(own);
		return node ? [node] : [];
	};
	const declared = (): Record<string, Field> => {
		const fields: Record<string, Field> = {};
		at++;
		while (at < words.length && words[at] !== ']') {
			const how = words[at++]!, name = words[(at += 2) - 1]!;
			if (/^(field|exposedField|initializeOnly|inputOutput)$/.test(how)) fields[name] = value();
		}
		at++;
		return fields;
	};
	/** Reads a node, or steps over what isn't one. */
	const thing = (own?: Record<string, Field>): Thing | undefined => {
		const w = words[at++]!;
		if (w === 'USE') return names.get(words[at++]!);
		if (w === 'DEF') { const name = words[at++]!, node = thing(own); if (node) names.set(name, node); return node; }
		if (w === 'PROTO') { const name = words[at++]!, fields = declared(); kinds.set(name, { from: at + 1, fields }); skip(); return undefined; }
		if (w === 'EXTERNPROTO') { at++, skip(); words[at] === '[' ? skip() : at++; return undefined; }
		if (w === 'ROUTE') {
			const [from, event] = words[at]!.split('.'), [to, field] = words[(at += 3) - 1]!.split('.'), [a, b] = [names.get(from!), names.get(to!)];
			if (a && b) routes.push([a, event!, b, field!]);
			return undefined;
		}
		if (words[at] !== '{') return undefined;
		const node: Thing = { type: w, fields: {} };
		at++;
		while (at < words.length && words[at] !== '}') {
			if (/^(ROUTE|PROTO|EXTERNPROTO)$/.test(words[at]!)) { thing(own); continue; }
			const name = words[at++]!;
			// What a script says of itself.
			if (/^(eventIn|eventOut|inputOnly|outputOnly)$/.test(name) && w === 'Script') { at += 2; if (words[at] === 'IS') at += 2; }
			else if (/^(field|exposedField|initializeOnly|inputOutput)$/.test(name)) (at += 2), value(own);
			else node.fields[name] = value(own);
		}
		at++;
		const kind = kinds.get(w);
		if (!kind) return node;
		// One of the file's own kinds is what its body makes of the fields given.
		const back = at, all = { ...kind.fields, ...node.fields };
		at = kind.from;
		let first: Thing | undefined;
		while (at < words.length && words[at] !== '}') { const made = thing(all); first ??= made; }
		at = back;
		return first;
	};
	const top: Thing[] = [];
	while (at < words.length) { const node = thing(); if (node) top.push(node); }
	return sceneOf(top, routes, warn);
};

const PLACES: Readonly<Record<string, string>> = { Coordinate: 'coord', CoordinateDouble: 'coord', Color: 'color', ColorRGBA: 'color', Normal: 'normal', TextureCoordinate: 'texCoord', Material: 'material', ImageTexture: 'texture', PixelTexture: 'texture', TextureTransform: 'textureTransform', Appearance: 'appearance' };

/** X3D as XML (`.x3d`), for `loadModel()`. */
export const x3d: ModelReader = (file, { warn }) => {
	const names = new Map<string, Thing>(), routes: Route[] = [], scene = childrenOf(childrenOf(parseXML(latin(file)), 'X3D')[0], 'Scene')[0];
	if (!scene) throw new Error('ather3d: this is not an X3D file');
	const read = (x: Xml): Thing | undefined => {
		const { DEF, USE, containerField: _, ...attrs } = x.attrs;
		if (USE) return names.get(USE);
		if (x.tag === 'ROUTE') {
			const [from, to] = [names.get(attrs['fromNode']!), names.get(attrs['toNode']!)];
			if (from && to) routes.push([from, attrs['fromField']!, to, attrs['toField']!]);
			return undefined;
		}
		const fields: Record<string, Field> = {}, node: Thing = { type: x.tag, fields };
		if (DEF) names.set(DEF, node);
		for (const [name, text] of Object.entries(attrs)) {
			const parts = text.trim().split(/[\s,]+/), all = parts.map(Number);
			fields[name] = text.trim() && !all.some(Number.isNaN) ? all : text === 'true' || text === 'false' ? [text === 'true'] : /^\s*"/.test(text) ? Array.from(text.matchAll(/"((?:[^"\\]|\\.)*)"/g), (m) => m[1]!) : [text];
		}
		for (const kid of x.children) {
			const made = read(kid), place = kid.attrs['containerField'] ?? PLACES[kid.tag] ?? (x.tag === 'Shape' ? 'geometry' : 'children');
			if (made) fields[place] = [...(fields[place] ?? []), made];
		}
		return node;
	};
	return sceneOf(scene.children.map(read).filter((t) => t !== undefined), routes, warn);
};
