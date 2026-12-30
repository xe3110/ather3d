// STEP files (.step, .stp): solids and surfaces by their exact faces, in the assemblies they are put together as.
import { SceneNode, type GeometryData, type MaterialData } from '../core/index.ts';
import { createMat4, invertMat4, multiplyMat4, type Mat4 } from '../math/index.ts';
import { meshFace } from './brep.ts';
import { trace, type Frame } from './curves.ts';
import { exactFaces } from './exact-faces.ts';
import { exactShapes, type Exact } from './exact.ts';
import { grown, linear, looseGeometry, type Grown } from './faces.ts';
import type { Model, ModelMaterial, ModelMesh, ModelReader } from './load.ts';
import { list, num, readThings, Ref, text, type Thing, type Value } from './part21.ts';
import { place } from './pose.ts';

const NAMED: Readonly<Record<string, readonly [number, number, number]>> = { red: [1, 0, 0], green: [0, 1, 0], blue: [0, 0, 1], yellow: [1, 1, 0], magenta: [1, 0, 1], cyan: [0, 1, 1], black: [0, 0, 0], white: [1, 1, 1] };
const matrix = ({ o, x, y, z }: Frame): Mat4 => new Float32Array([...x, 0, ...y, 0, ...z, 0, ...o, 1]) as Mat4;
const between = (from: Mat4, to: Mat4): Mat4 => { const back = createMat4(); invertMat4(back, from); return multiplyMat4(createMat4(), to, back); };

/** STEP models (`.step`, `.stp`; AP203, AP214 and AP242), for `loadModel()`: solids, surfaces, ready-made triangles and loose curves, with their colors, in their assemblies, parts in files of their own too. */
export const step: ModelReader = async (file, source) => {
	const { warn, read, font } = source;
	const things = readThings(file), { get, all } = things, root = new SceneNode(), meshes: ModelMesh[] = [], id = (v: Value): number => get(v)?.id ?? -1;
	let angle = 1;
	const exact: Exact = exactShapes(things, 1, () => angle, warn), facesOf = exactFaces(exact, things, 1, () => angle, warn);
	/** How much a unit is: of meters, or radians. */
	const worth = (v: Value): number => {
		const t = get(v), p = t?.parts ?? {}, si = p.SIUNIT ?? (t?.type === 'SIUNIT' ? t.args.slice(-2) : undefined), other = p.CONVERSIONBASEDUNIT;
		if (si) return ({ '.KILO.': 1e3, '.DECI.': 0.1, '.CENTI.': 0.01, '.MILLI.': 1e-3, '.MICRO.': 1e-6, '.NANO.': 1e-9 } as Record<string, number>)[text(si[0])] ?? 1;
		const by = get(other?.[1]), a = by?.parts?.MEASUREWITHUNIT ?? by?.args;
		return a ? num(a[0], 1) * worth(a[1]) : 1;
	};
	const unitsOf = (rep: Thing): [length: number, angle: number] => {
		const units = list(get(rep.args[2])?.parts?.GLOBALUNITASSIGNEDCONTEXT?.[0]), of = (kind: string): number => { const u = units.find((x) => get(x)?.parts?.[kind]); return u ? worth(u) : 0; };
		return [of('LENGTHUNIT') || 0.001, of('PLANEANGLEUNIT') || 1];
	};
	// Colors, by what has them.
	type Look = readonly [r: number, g: number, b: number, a: number];
	const looks = new Map<number, Look>();
	const colorIn = (v: Value, surface: boolean, depth = 0): Look | undefined => {
		const t = get(v);
		if (!t || depth > 9 || (surface && t.type === 'CURVESTYLE')) return undefined;
		if (t.type === 'COLOURRGB') return [linear(num(t.args[1])), linear(num(t.args[2])), linear(num(t.args[3])), 1];
		const named = /^DRAUGHTINGPREDEFINEDCOLOUR/.test(t.type) && NAMED[text(t.args[0]).toLowerCase()];
		if (named) return [...named, 1];
		let found: Look | undefined, clear = 0;
		for (const a of t.args.flatMap((x) => (Array.isArray(x) ? (x as Value[]) : [x]))) { if (get(a)?.type === 'SURFACESTYLETRANSPARENT') clear = num(get(a)!.args[0]); else if (a instanceof Ref) found ??= colorIn(a, surface, depth + 1); }
		return found && [found[0], found[1], found[2], found[3] * (1 - clear)];
	};
	for (const t of all('STYLEDITEM', 'OVERRIDINGSTYLEDITEM')) { const look = colorIn(t.args[1]!, true) ?? list(t.args[1]).map((s) => colorIn(s, true) ?? colorIn(s, false)).find((c) => c); if (look) looks.set(id(t.args[2]), look); }
	const made = new Map<string, ModelMaterial>(), materialOf = (look: Look = [0.6, 0.6, 0.6, 1]): ModelMaterial => {
		const key = look.join(), data: Partial<MaterialData> = { baseColor: [...look], roughness: 0.5, doubleSided: true, ...(look[3] < 1 ? { alphaMode: 'blend' as const } : {}) };
		let m = made.get(key);
		if (!m) made.set(key, (m = { name: `color ${made.size + 1}`, data }));
		return m;
	};

	/** What a shape is made of: its faces, one part for each color, its loose curves, and other shapes within it. */
	interface Shown { readonly parts: { geometry: GeometryData; look: Look | undefined }[]; readonly within: { rep: Value; matrix: Mat4; look: Look | undefined }[] }
	const shown = new Map<number, Shown>(), links = new Map<number, Value[]>();
	for (const { args } of all('SHAPEREPRESENTATIONRELATIONSHIP')) for (const [a, b] of [[args[2], args[3]], [args[3], args[2]]]) links.set(id(a), [...(links.get(id(a)) ?? []), b]);
	const triangles = (t: Thing, to: Grown): void => {
		// Corners by number, through a list of the points used here if there is one.
		const { args: a, type } = t, points = list(get(a[1])?.args[2]).map(list), normals = list(a[3]).map(list), face = type.endsWith('FACE') ? 1 : 0, used = list(a[4 + face]), base = to.positions.length / 3;
		const strips = list(a[5 + face]).map((s) => list(s).map((i) => num(i) - 1)), fans = /^COMPLEX/.test(type) ? list(a[6 + face]).map((s) => list(s).map((i) => num(i) - 1)) : undefined;
		const tris = fans ? [...strips.flatMap((s) => s.slice(2).map((c, i) => (i % 2 ? [s[i + 1]!, s[i]!, c] : [s[i]!, s[i + 1]!, c]))), ...fans.flatMap((s) => s.slice(2).map((c, i) => [s[0]!, s[i + 1]!, c]))] : strips;
		const corner = (i: number): readonly Value[] => points[used.length ? num(used[i]) - 1 : i] ?? [];
		for (const [k, tri] of tris.entries()) {
			const [p, q, r] = tri.map((i) => corner(i).map((x) => num(x))) as [number[], number[], number[]], n = [0, 1, 2].map((x) => (q[(x + 1) % 3]! - p[(x + 1) % 3]!) * (r[(x + 2) % 3]! - p[(x + 2) % 3]!) - (q[(x + 2) % 3]! - p[(x + 2) % 3]!) * (r[(x + 1) % 3]! - p[(x + 1) % 3]!)), long = Math.hypot(...n) || 1;
			tri.forEach((i, c) => { to.positions.push(...[p, q, r][c]!); to.normals.push(...(normals.length > 1 ? normals[i]! : normals[0] ?? n.map((x) => x / long)).map((x) => num(x))); to.indices.push(base + k * 3 + c); });
		}
	};
	/** Triangles and lines, by color. */
	const sorted = (): { parts: () => Shown['parts']; partOf: (look: Look | undefined) => { to: Grown; lines: number[] } } => {
		const all = new Map<string, { look: Look | undefined; to: Grown; lines: number[] }>();
		return {
			partOf(look) { const key = look?.join() ?? ''; let p = all.get(key); if (!p) all.set(key, (p = { look, to: { positions: [], normals: [], indices: [] }, lines: [] })); return p; },
			parts: () => [...all.values()].flatMap(({ look, to, lines }) => [...(to.indices.length ? [{ look, geometry: grown(to) }] : []), ...(lines.length ? [{ look, geometry: looseGeometry('lines', new Float32Array(lines)) }] : [])]),
		};
	};
	const show = (rep: Thing): Shown => {
		let out = shown.get(rep.id);
		if (out) return out;
		shown.set(rep.id, (out = { parts: [], within: [] }));
		const { parts, partOf } = sorted();
		const shells = (vs: readonly Value[], look: Look | undefined, flip = false): void => {
			for (const v of vs) for (const { id: f, shell, face, off } of facesOf(v, flip)) {
				if (!meshFace(face, partOf(looks.get(f) ?? looks.get(id(v)) ?? looks.get(shell) ?? look).to, off)) warn('some faces have no edges that make sense, and are left out');
			}
		};
		const item = (v: Value, over?: Look): void => {
			const t = get(v);
			if (!t) return;
			const look = looks.get(t.id) ?? over, a = t.args;
			let type = t.type || Object.keys(t.parts!).find((k) => /BREP/.test(k)) || '';
			if (type === 'MANIFOLDSOLIDBREP' || type === 'FACETEDBREP') shells([a[1] ?? t.parts?.MANIFOLDSOLIDBREP?.[0]], look);
			else if (type === 'BREPWITHVOIDS') shells([a[1], ...list(a[2])], look);
			else if (type === 'SHELLBASEDSURFACEMODEL' || type === 'FACEBASEDSURFACEMODEL') shells(list(a[1]), look);
			else if (type === 'OPENSHELL' || type === 'CLOSEDSHELL' || type === 'CONNECTEDFACESET') shells([v], look);
			else if (type === 'MAPPEDITEM') {
				const from = get(a[1])!;
				out!.within.push({ rep: from.args[1], look, matrix: between(matrix(exact.frame(from.args[0])), matrix(exact.frame(a[2]))) });
			} else if (type === 'TESSELLATEDSOLID' || type === 'TESSELLATEDSHELL' || type === 'GEOMETRICSET' || type === 'GEOMETRICCURVESET') for (const x of list(a[1])) item(x, look);
			else if (/TRIANGULATED(FACE|SURFACESET)$/.test(type)) triangles(t, partOf(look).to);
			else if (/CURVE|LINE$|CIRCLE|ELLIPSE/.test(type) || t.parts?.BSPLINECURVE) {
				const c = exact.curve(v), points = c && trace(c), { lines } = partOf(look);
				points?.forEach((p, i) => i && lines.push(...points[i - 1]!, ...p));
			} else if (!/PLACEMENT|POINT|^DIRECTION|^PLANE$|TEXT|ANNOTATION|DRAUGHTING|CALLOUT|SYMBOL/.test(type ||= Object.keys(t.parts!)[0]!)) warn(`shapes of the type ${type} are left out`);
		};
		angle = unitsOf(rep)[1];
		// The same shape may be told in more than one list.
		const seen = new Set<number>(), look = (r: Thing): void => { if (seen.has(r.id)) return; seen.add(r.id); for (const v of list(r.args[1])) item(v, looks.get(r.id)); for (const other of links.get(r.id) ?? []) { const o = get(other); if (o) look(o); } };
		look(rep);
		out.parts.push(...parts());
		return out;
	};
	let meters = 0;
	/** Dimensions and notes, on a node of their own, to be hidden together. */
	const notes = things.kinds().some((k) => /ANNOTATION.*OCCURRENCE$|CALLOUT$|^DRAUGHTINGMODEL$/.test(k)) ? await (await import('./step-notes.ts')).notesOf({ things, frame: exact.frame, curve: exact.curve, colorIn, warn, font }) : undefined;
	const annotate = (key: number, parent: SceneNode): void => {
		const all = notes?.of.get(key);
		if (!all) return;
		notes!.of.delete(key);
		const { parts, partOf } = sorted(), node = new SceneNode({ name: 'dimensions and notes' });
		for (const t of all) { const look = notes!.look(t), part = partOf(look); notes!.draw(t, part, (v) => triangles(get(v)!, part.to)); }
		const own = parts();
		if (own.length) parent.add(node);
		for (const { geometry, look } of own) meshes.push({ node, geometry, material: materialOf(look) });
	};
	const put = (rep: Thing | undefined, node: SceneNode, over?: Look, depth = 0): void => {
		if (!rep || depth > 30) return;
		const { parts, within } = show(rep);
		for (const { geometry, look } of parts) meshes.push({ node, geometry, material: materialOf(look ?? over) });
		for (const w of within) { const child = place(new SceneNode({ name: text(get(w.rep)?.args[0]) }), w.matrix); node.add(child), put(get(w.rep), child, w.look ?? over, depth + 1); }
	};

	// Products, what shape each has, and which are parts of which.
	const shapes = new Map<number, Thing>(), used = new Set<number>(), ways = new Map<number, Thing>(), kids = new Map<number, Thing[]>();
	for (const { args } of all('SHAPEDEFINITIONREPRESENTATION')) { const rep = get(args[1]), of = get(get(args[0])?.args[2]); if (rep && of && !shapes.has(of.id)) shapes.set(of.id, rep); }
	for (const { args } of all('CONTEXTDEPENDENTSHAPEREPRESENTATION')) { const t = get(args[0]); if (t) ways.set(id(get(args[1])?.args[2]), t); }
	for (const t of all('NEXTASSEMBLYUSAGEOCCURRENCE')) { const parent = id(t.args[3]); used.add(id(t.args[4])); (kids.get(parent) ?? kids.set(parent, []).get(parent)!).push(t); }
	const nameOf = (product: Thing | undefined): string => { const p = get(get(product?.args[2])?.args[2]); return text(p?.args[1]) || text(p?.args[0]); };
	const elsewhere = new Map<number, string>(), wanted: { node: SceneNode; name: string; size: number }[] = [];
	for (const { args } of all('APPLIEDDOCUMENTREFERENCE')) for (const v of list(args[2])) elsewhere.set(id(v), text(get(args[0])?.args[0]));
	const build = (product: Thing | undefined, name = '', depth = 0): SceneNode => {
		const node = new SceneNode({ name: nameOf(product) || name }), rep = product && shapes.get(product.id);
		if (rep) {
			meters ||= unitsOf(rep)[0];
			const before = meshes.length, name = elsewhere.get(product.id);
			put(rep, node);
			for (const r of [rep.id, ...(links.get(rep.id) ?? []).map(id)]) annotate(r, node);
			if (name && meshes.length === before && !kids.has(product.id)) wanted.push({ node, name, size: unitsOf(rep)[0] });
		}
		if (depth < 30) for (const use of kids.get(product?.id ?? -1) ?? []) {
			const child = get(use.args[4]), sub = build(child, text(use.args[1]), depth + 1), parts = ways.get(use.id)?.parts, move = get(parts?.REPRESENTATIONRELATIONSHIPWITHTRANSFORMATION?.[0]), own = child && shapes.get(child.id);
			if (move?.type === 'ITEMDEFINEDTRANSFORMATION') {
				// From where it is in its own shape to where it goes in the other: the first belongs to the first shape.
				const [a, b] = [move.args[2], move.args[3]].map((v) => matrix(exact.frame(v))) as [Mat4, Mat4], ahead = id(parts!.REPRESENTATIONRELATIONSHIP?.[2]) !== rep?.id;
				place(sub, ahead ? between(a, b) : between(b, a));
			}
			const scale = own && rep ? unitsOf(own)[0] / unitsOf(rep)[0] : 1;
			if (Math.abs(scale - 1) > 1e-6) sub.setScale(scale, scale, scale);
			node.add(sub);
		}
		return node;
	};
	const tops = all('PRODUCTDEFINITION', 'PRODUCTDEFINITIONWITHASSOCIATEDDOCUMENTS').filter((p) => !used.has(p.id) && (shapes.has(p.id) || kids.has(p.id)));
	for (const p of tops) root.add(build(p));
	// Files that only have shapes.
	if (!meshes.length) for (const rep of all('ADVANCEDBREPSHAPEREPRESENTATION', 'MANIFOLDSURFACESHAPEREPRESENTATION', 'FACETEDBREPSHAPEREPRESENTATION', 'SHAPEREPRESENTATION', 'TESSELLATEDSHAPEREPRESENTATION')) { meters ||= unitsOf(rep)[0]; const node = new SceneNode({ name: text(rep.args[0]) }); root.add(node), put(rep, node); }
	for (const key of [...(notes?.of.keys() ?? [])]) annotate(key, root.children.length === 1 ? root.children[0]! : root);
	// Each file once, however often it is used.
	const files = new Map<string, Promise<Model | undefined>>(), open = async (name: string): Promise<Model | undefined> => {
		try { return await step(await read(name), { ...source, read: (n) => (n === name ? Promise.reject(new Error('ather3d: a STEP file names itself')) : read(n)) }); } catch { return void warn(`the STEP file "${name}", which has a part of this one, can't be read`); }
	};
	for (const { node, name, size } of wanted) {
		if (!files.has(name)) files.set(name, open(name));
		const model = await files.get(name);
		if (!model) continue;
		const copies = new Map<SceneNode, SceneNode>(), copy = (from: SceneNode): SceneNode => { const to = new SceneNode({ name: from.name }).setPosition(...from.position).setQuaternion(...from.quaternion).setScale(...from.scale); copies.set(from, to); for (const c of from.children) to.add(copy(c)); return to; }, top = copy(model.root), scale = model.meters! / size;
		if (Math.abs(scale - 1) > 1e-6) top.setScale(scale, scale, scale);
		node.add(top);
		for (const m of model.meshes) meshes.push({ ...m, node: copies.get(m.node)! });
	}
	if (!meshes.length) warn('the STEP file has no shapes in it');
	return { root, meshes, up: 'z', meters: meters || 0.001 };
};
