// The dimensions, notes and symbols of STEP files (PMI), as their authors drew them. Loaded on demand.
import type { Font } from '../text/font.ts';
import { along, frame, out, trace, type Curve, type Frame, type V3 } from './curves.ts';
import { addArea, addHead, addLine, addWords, type Drawn } from './notes.ts';
import type { Thing, Things, Value } from './part21.ts';
import type { Pen } from './words.ts';

// Its own copies: imports would make the reader load one file more.
const list = (v: Value): readonly Value[] => (Array.isArray(v) ? v : []);
const num = (v: Value, otherwise = 0): number => (typeof v === 'number' ? v : v && typeof v === 'object' && 'type' in v ? num(v.args[0], otherwise) : otherwise);
const text = (v: Value): string => (typeof v === 'string' ? v : '');

type Look = readonly [r: number, g: number, b: number, a: number];
/** What of the file's reader this takes. */
export interface StepDrawing {
	readonly things: Things;
	readonly frame: (v: Value) => Frame;
	readonly curve: (v: Value) => Curve | undefined;
	readonly colorIn: (v: Value, surface: boolean) => Look | undefined;
	readonly warn: (message: string) => void;
	readonly font: Font | undefined;
}
/** Where a type's own values are, if it is one of several at once. */
const partOf = (t: Thing | undefined, name: string): readonly Value[] | undefined => (t?.type === name ? t.args : t?.parts?.[name]);
const named = (t: Thing, kind: RegExp): boolean => (t.type ? kind.test(t.type) : Object.keys(t.parts!).some((k) => kind.test(k)));

/** @internal What there is to draw, by the shape it belongs to (0: any), which draws each with `draw`. */
export async function notesOf({ things: { all, kinds, get }, frame: frameOf, curve, colorIn, warn, font }: StepDrawing): Promise<{ of: Map<number, Thing[]>; look: (t: Thing) => Look | undefined; draw: (t: Thing, to: Drawn, faces: (v: Value) => void) => void }> {
	const every = [...new Set(all('', ...kinds().filter((k) => /ANNOTATION.*OCCURRENCE$|DRAUGHTINGMODEL$/.test(k))))], shown = every.filter((t) => named(t, /ANNOTATION.*OCCURRENCE$/)), of = new Map<number, Thing[]>(), home = new Map<number, number>();
	// A drawing's model lists what is in it, and is tied to the shape it is about.
	const ties = new Map<number, number>();
	for (const { args } of all('MECHANICALDESIGNANDDRAUGHTINGRELATIONSHIP', 'REPRESENTATIONRELATIONSHIP')) for (const [a, b] of [[args[2], args[3]], [args[3], args[2]]]) if (get(a) && get(b) && !named(get(b)!, /DRAUGHTINGMODEL/)) ties.set(get(a)!.id, get(b)!.id);
	for (const model of every.filter((t) => named(t, /^DRAUGHTINGMODEL$/))) {
		const to = ties.get(model.id), visit = (v: Value, depth: number): void => { const t = get(v); if (!t || depth > 4 || home.has(t.id)) return; if (named(t, /ANNOTATIONPLANE|CALLOUT|OCCURRENCE$/)) { home.set(t.id, to!); for (const a of t.args) for (const x of list(a)) visit(x, depth + 1); } };
		if (to) for (const v of list((partOf(model, 'DRAUGHTINGMODEL')?.[1] ?? model.parts?.REPRESENTATION?.[1]) as Value)) visit(v, 0);
	}
	for (const t of shown) { const at = home.get(t.id) ?? 0; (of.get(at) ?? of.set(at, []).get(at)!).push(t); }
	const styled = (t: Thing): readonly Value[] => t.parts?.STYLEDITEM ?? t.args.slice(-2);
	let pen: Pen | undefined;
	if (kinds().includes('TEXTLITERAL')) pen = await (await import('./words.ts')).penOf(font, warn);
	/** What the style of words says about their box. */
	const box = (v: Value, what: string, depth = 0): number | undefined => { const t = get(v); if (!t || depth > 5) return undefined; if (t.type === what) return num(t.args[0]); for (const a of t.args.flatMap((x) => (Array.isArray(x) ? (x as Value[]) : [x]))) { const n = typeof a === 'object' ? box(a, what, depth + 1) : undefined; if (n !== undefined) return n; } return undefined; };
	const look = (t: Thing): Look | undefined => list(styled(t)[0]).map((s) => colorIn(s, true) ?? colorIn(s, false)).find((c) => c);
	const draw = (top: Thing, to: Drawn, faces: (v: Value) => void): void => {
		const [styles, item] = styled(top), go = (v: Value, depth: number): void => {
			const t = get(v);
			if (!t || depth > 9) return;
			const a = t.args, set = partOf(t, 'TESSELLATEDGEOMETRICSET'), area = partOf(t, 'ANNOTATIONFILLAREA');
			if (set) {
				const place = t.parts?.REPOSITIONEDTESSELLATEDITEM, before = [to.to.positions.length, to.to.normals.length, to.lines.length];
				for (const x of list(set[t.type ? 1 : 0])) go(x, depth + 1);
				if (place) { const f = frameOf(place[0]); for (const [k, l] of [to.to.positions, to.to.normals, to.lines].entries()) for (let i = before[k]!; i < l.length; i += 3) { const p = out(k === 1 ? { ...f, o: [0, 0, 0] } : f, l[i]!, l[i + 1]!, l[i + 2]!); for (let j = 0; j < 3; j++) l[i + j] = p[j]!; } }
			} else if (t.type === 'TESSELLATEDCURVESET') {
				const points = list(get(a[1])?.args[2]);
				for (const l of list(a[2])) addLine(to, list(l).map((i) => list(points[num(i) - 1]).map((x) => num(x)) as V3));
			} else if (/TRIANGULATED/.test(t.type)) faces(v);
			else if (t.type === 'GEOMETRICSET' || t.type === 'GEOMETRICCURVESET' || t.type === 'COMPOSITETEXT') for (const x of list(a[1])) go(x, depth + 1);
			else if (area) { const loops = list(area[t.type ? 1 : 0]).flatMap((x) => { const c = curve(x); return c ? [trace(c)] : []; }), [p, q, r] = loops[0] ?? []; if (p && q && r) addArea(to, loops, frame(p).z); }
			else if (t.type === 'TEXTLITERAL') {
				// Where on the line the words are, and which way they run, is told in words too.
				const f = frameOf(a[2]), size = list(styles).map((s) => box(s, 'BOXHEIGHT')).find((n) => n) ?? 3, side = text(a[3]);
				if (pen) text(a[1]).split(/\r?\n/).forEach((line, i) => addWords(to, pen, line, { ...f, o: along(f.o, f.y, -i * size * 1.6) }, size, 0, /right/i.test(side) ? 1 : /cent/i.test(side) ? 0.5 : 0));
			} else if (t.type === 'DEFINEDSYMBOL') {
				const kind = text(get(a[1])?.args[0]), at = get(a[2]), f = frameOf(at?.args[1]), size = [num(at?.args[2], 1), num(at?.args[3], 1)] as const;
				addHead(to, f.o, along([0, 0, 0], f.x, -1), f.y, f.z, [size[0], size[1] / (/arrow/.test(kind) ? 3 : 1)], /dot|origin/.test(kind) ? 'ball' : /box/.test(kind) ? 'box' : /slash|integral/.test(kind) ? 'slash' : /open/.test(kind) ? 'open' : 'arrow', /filled|^dot/.test(kind));
			} else if (named(t, /CURVE|LINE$|CIRCLE|ELLIPSE/)) { const c = curve(v); if (c) addLine(to, trace(c)); }
			else if (!/PLACEMENT|POINT|PLANE/.test(t.type)) warn(`annotations of the type ${t.type || Object.keys(t.parts!)[0]} are left out`);
		};
		go(item, 0);
	};
	return { of, look, draw };
}
