// Buildings (.ifc): their parts by name, in the storeys they are in, with doors and windows cut from the walls.
import { SceneNode, type GeometryData, type MaterialData } from '../core/index.ts';
import { invertMat4, multiplyMat4, type Mat4 } from '../math/index.ts';
import { along, cross, dot, ellipse, frame, strays, trace, unit, type Curve, type Frame, type V3 } from './curves.ts';
import type { Solid } from './csg.ts';
import { fill, outward, shade, sweep, type Way } from './sweeps.ts';
import { exactShapes } from './exact.ts';
import { grown, linear } from './faces.ts';
import type { ModelMaterial, ModelMesh, ModelReader } from './load.ts';
import { list, num, readThings, Ref, text, type Thing, type Value } from './part21.ts';
import { place } from './pose.ts';

type Look = readonly [r: number, g: number, b: number, a: number];
/** Something to show, or to cut with, and its color if it has its own. */
interface Body { readonly solid: Solid; readonly look: Look | undefined }
/** What is shown for a thing: bodies of its own, and shapes that others show too, each put somewhere. */
interface Shown { readonly bodies: Body[]; readonly within: { readonly rep: Thing; readonly matrix: Mat4; readonly look: Look | undefined }[] }

// Places far from the middle of the world need more than 32 bits.
const times = (a: Mat4, b: Mat4): Mat4 => multiplyMat4(new Array<number>(16) as unknown as Mat4, a, b), undone = (a: Mat4): Mat4 => { const out = new Array<number>(16) as unknown as Mat4; invertMat4(out, a); return out; };
const matrixOf = (x: V3, y: V3, z: V3, o: V3): Mat4 => [...x, 0, ...y, 0, ...z, 0, ...o, 1] as unknown as Mat4, SAME = matrixOf([1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]);
const by = (m: Mat4): Way => (p) => [0, 1, 2].map((k) => m[k]! * p[0] + m[4 + k]! * p[1] + m[8 + k]! * p[2] + m[12 + k]!) as V3;
const moved = (s: Solid, way: Way): Solid => ({ points: s.points.map((p) => way(p as V3)), tris: s.tris });
const HIDDEN = /^(OPENING|SPACE$|VIRTUAL|ANNOTATION|GRID|STRUCTURAL|SPATIALZONE|EXTERNALSPATIAL)/, FLAT = /^(Axis|FootPrint|Box|Annotation|Plan|Profile|CoG|Clearance|Reference|Lighting|Surface)/i;

/** IFC models (`.ifc`, 2x3 to 4x3), for `loadModel()`: walls, slabs, doors and the rest, as a tree of the project's site, buildings and storeys, with their colors. Spaces and openings aren't shown. */
export const ifc: ModelReader = async (file, { warn }) => {
	const things = readThings(file), { get, all } = things, root = new SceneNode(), meshes: ModelMesh[] = [];
	const units = all('UNITASSIGNMENT').flatMap(({ args }) => list(args[0])).map(get), worth = (t: Thing | undefined): number => {
		if (!t) return 1;
		if (t.type === 'SIUNIT') return ({ '.KILO.': 1e3, '.DECI.': 0.1, '.CENTI.': 0.01, '.MILLI.': 1e-3, '.MICRO.': 1e-6 } as Record<string, number>)[text(t.args[2])] ?? 1;
		const other = get(t.args[3])?.args;
		return other ? num(other[0], 1) * worth(get(other[1])) : 1;
	}, unitOf = (kind: string): number => worth(units.find((t) => t?.args[1] === kind)), meters = unitOf('.LENGTHUNIT.'), angle = unitOf('.PLANEANGLEUNIT.');
	const exact = exactShapes(things, 0, () => angle, warn), curved = things.all('ADVANCEDFACE', 'FACESURFACE', 'EDGELOOP').length ? await import('./ifc-faces.ts') : undefined, matrix = (v: Value): Mat4 => { const { o, x, y, z } = v === undefined ? frame([0, 0, 0]) : exact.frame(v); return matrixOf(x, y, z, o); };
	const placed = new Map<number, Mat4>(), world = (v: Value): Mat4 => {
		const t = get(v);
		if (t?.type !== 'LOCALPLACEMENT') return SAME;
		let m = placed.get(t.id);
		if (!m) placed.set(t.id, (m = times(world(t.args[0]), matrix(t.args[1]))));
		return m;
	};
	/** A turn, a move and a size, as mapped shapes have them. */
	const operator = (v: Value): Mat4 => {
		const t = get(v), a = t?.args ?? [], s = num(a[3], 1), three = t?.type.includes('3D'), way = (x: Value, or: V3): V3 => (get(x) ? unit(exact.point(x)) : or);
		if (!t) return SAME;
		const z = three ? way(a[4], [0, 0, 1]) : ([0, 0, 1] as V3), f = frame([0, 0, 0], z, way(a[0], [1, 0, 0])), y = way(a[1], f.y), rest = t.type.endsWith('NONUNIFORM') ? a.slice(three ? 5 : 4) : [], size = (d: V3, k: number): V3 => along([0, 0, 0], d, k);
		return matrixOf(size(f.x, s), size(dot(y, f.y) < 0 ? size(f.y, -1) : f.y, num(rest[0], s)), size(z, num(rest[1], s)), exact.point(a[2]));
	};

	// Flat outlines: what is around first, then the holes in it.
	const ring = (r: number, r2 = r): V3[] => trace(ellipse(frame([0, 0, 0], [0, 0, 1], [1, 0, 0]), r, r2)).slice(0, -1);
	/** Corners given in turn, each rounded off by so much. */
	const rounded = (corners: readonly (readonly [x: number, y: number, round?: number])[]): V3[] => corners.flatMap(([x, y, r = 0], i) => {
		const p: V3 = [x, y, 0], [a, b] = [corners[(i || corners.length) - 1]!, corners[(i + 1) % corners.length]!].map((q) => unit([q[0] - x, q[1] - y, 0])) as [V3, V3], half = Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) / 2;
		if (!(r > 0) || half > 1.56) return [p];
		const o = along(p, unit(along(a, b, 1)), r / Math.sin(half)), from = along(along(p, a, r / Math.tan(half)), o, -1), to = along(along(p, b, r / Math.tan(half)), o, -1), sweep = Math.PI - half * 2, n = Math.max(2, Math.ceil(sweep / 0.3));
		return Array.from({ length: n + 1 }, (_, k) => { const t = k / n; return along(along(o, from, Math.sin((1 - t) * sweep) / Math.sin(sweep)), to, Math.sin(t * sweep) / Math.sin(sweep)); });
	});
	const box = (x: number, y: number, r = 0): V3[] => rounded([[-x / 2, -y / 2, r], [x / 2, -y / 2, r], [x / 2, y / 2, r], [-x / 2, y / 2, r]]);
	const flatCurve = (v: Value): V3[] => { const c = exact.curve(v), points = c ? trace(c, strays(Math.max(...c.stops.map((t) => Math.hypot(...along(c.at(t), c.at(c.stops[0]!), -1)))))) : [], [a, b] = [points[0], points.at(-1)]; return a && b && Math.hypot(...along(a, b, -1)) < 1e-6 / meters ? points.slice(0, -1) : points; };
	const profiles = (v: Value): V3[][][] => {
		const t = get(v), a = t?.args ?? [], n = (i: number): number => num(a[i]), at = by(get(a[2]) && /PROFILEDEF$/.test(t!.type) && /AXIS2/.test(get(a[2])!.type) ? matrix(a[2]) : SAME), put = (...loops: V3[][]): V3[][][] => [loops.map((l) => l.map(at))];
		const [w, h, web, edge, r] = [n(3), n(4), n(5), n(6), n(7)] as const;
		switch (t?.type) {
			case 'RECTANGLEPROFILEDEF': return put(box(w, h));
			case 'ROUNDEDRECTANGLEPROFILEDEF': return put(box(w, h, web));
			case 'RECTANGLEHOLLOWPROFILEDEF': return put(box(w, h, r), box(w - 2 * web, h - 2 * web, edge));
			case 'CIRCLEPROFILEDEF': return put(ring(w));
			case 'CIRCLEHOLLOWPROFILEDEF': return put(ring(w), ring(w - h));
			case 'ELLIPSEPROFILEDEF': return put(ring(w, h));
			case 'ISHAPEPROFILEDEF': case 'ASYMMETRICISHAPEPROFILEDEF': {
				// Told by its foot; its head may be another size.
				const uneven = t.type[0] === 'A', x = w / 2, y = h / 2, s = web / 2, X = uneven ? n(8) / 2 : x, top = uneven ? n(9) || edge : edge, R = uneven ? n(10) : r;
				return put(rounded([[-x, -y], [x, -y], [x, edge - y], [s, edge - y, r], [s, y - top, R], [X, y - top], [X, y], [-X, y], [-X, y - top], [-s, y - top, R], [-s, edge - y, r], [-x, edge - y]]));
			}
			case 'LSHAPEPROFILEDEF': { const x = (h || w) / 2, y = w / 2; return put(rounded([[-x, -y], [x, -y], [x, web - y, n(7)], [web - x, web - y, edge], [web - x, y, n(7)], [-x, y]])); }
			case 'TSHAPEPROFILEDEF': { const x = h / 2, y = w / 2, s = web / 2; return put(rounded([[-s, -y], [s, -y], [s, y - edge, r], [x, y - edge], [x, y], [-x, y], [-x, y - edge], [-s, y - edge, r]])); }
			case 'USHAPEPROFILEDEF': { const x = h / 2, y = w / 2; return put(rounded([[-x, -y], [x, -y], [x, edge - y], [web - x, edge - y, r], [web - x, y - edge, r], [x, y - edge], [x, y], [-x, y]])); }
			case 'ZSHAPEPROFILEDEF': { const x = h - web / 2, y = w / 2, s = web / 2; return put(rounded([[-s, -y], [x, -y], [x, edge - y], [s, edge - y, r], [s, y], [-x, y], [-x, y - edge], [-s, y - edge, r]])); }
			case 'CSHAPEPROFILEDEF': { const x = h / 2, y = w / 2, g = edge; return put(rounded([[-x, -y], [x, -y], [x, g - y], [x - web, g - y], [x - web, web - y], [web - x, web - y], [web - x, y - web], [x - web, y - web], [x - web, y - g], [x, y - g], [x, y], [-x, y]])); }
			case 'TRAPEZIUMPROFILEDEF': return put([[-w / 2, -web / 2, 0], [w / 2, -web / 2, 0], [edge - w / 2 + h, web / 2, 0], [edge - w / 2, web / 2, 0]]);
			case 'ARBITRARYCLOSEDPROFILEDEF': case 'ARBITRARYPROFILEDEFWITHVOIDS': return [[a[2], ...list(a[3])].map(flatCurve)];
			case 'COMPOSITEPROFILEDEF': return list(a[2]).flatMap(profiles);
			case 'DERIVEDPROFILEDEF': case 'MIRROREDPROFILEDEF': { const way = by(t.type[0] === 'M' ? matrixOf([-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]) : operator(a[3])); return profiles(a[2]).map((loops) => loops.map((l) => l.map(way))); }
			default: return warn(`outlines of the type ${t?.type} are left out`), [];
		}
	};
	const lift = (d: V3): Way => (p) => along(p, d, 1), turnsOf = (sweepOf: number): number => Math.max(3, Math.ceil(Math.abs(sweepOf) * 5));
	/** Places along a line, each square to it, `x` staying as near to `side` as it can. */
	const carry = (outlines: V3[][][], line: Curve | undefined, side?: V3): Solid => {
		const gap = 1e-6 / meters, points = line ? trace(line).filter((p, i, all) => !i || Math.hypot(...along(p, all[i - 1]!, -1)) > gap) : [], round = points.length > 3 && Math.hypot(...along(points[0]!, points.at(-1)!, -1)) <= gap, last = points.length - 1;
		let x = side;
		if (round) points.pop();
		return points.length < 2 ? { points: [], tris: [] } : sweep(outlines, points.map((p, i) => {
			const back = i || round ? unit(along(p, points[(i || last) - 1]!, -1)) : undefined, ahead = round || i < last ? unit(along(points[(i + 1) % points.length]!, p, -1)) : undefined, z = unit(back && ahead ? along(back, ahead, 1) : ahead ?? back!), f: Frame = frame(p, z, x), wide = back && ahead ? 1 / Math.max(0.3, Math.sqrt((1 + dot(back, ahead)) / 2)) : 1, bend = back && ahead ? along(ahead, back, -1) : z, on = Math.hypot(...bend) > 1e-6 ? unit(along(bend, z, -dot(bend, z))) : undefined;
			x = side ?? f.x;
			// Wider across a bend, to be as thick beside it.
			return ([a, b]) => { const d = along(along([0, 0, 0], f.x, a), f.y, b); return along(p, on && wide > 1 ? along(d, on, dot(d, on) * (wide - 1)) : d, 1); };
		}), round);
	};

	const looks = new Map<number, Look>(), lookIn = (v: Value, depth = 0): Look | undefined => {
		const t = get(v), a = t?.args ?? [];
		if (!t || depth > 6) return undefined;
		if (t.type === 'SURFACESTYLERENDERING' || t.type === 'SURFACESTYLESHADING') { const c = get(a[0])?.args ?? []; return [linear(num(c[1])), linear(num(c[2])), linear(num(c[3])), 1 - num(a[1])]; }
		if (/^(CURVE|FILLAREA|TEXT)STYLE/.test(t.type)) return undefined;
		for (const x of t.type === 'SURFACESTYLE' ? list(a[2]) : t.type === 'STYLEDITEM' ? list(a[1]) : t.type === 'STYLEDREPRESENTATION' ? list(a[3]) : list(a[0])) { const look = lookIn(x, depth + 1); if (look) return look; }
		return undefined;
	};
	for (const t of all('STYLEDITEM')) { const item = get(t.args[0]), look = item && lookIn(new Ref(t.id)); if (look) looks.set(item.id, look); }
	const stuff = new Map<number, Look>(), madeOf = (v: Value, depth = 0): Look | undefined => {
		const t = get(v);
		if (!t || depth > 5) return undefined;
		const own = stuff.get(t.id);
		if (own) return own;
		for (const x of t.args.flatMap((a) => (Array.isArray(a) ? (a as Value[]) : [a]))) { const look = x instanceof Ref ? madeOf(x, depth + 1) : undefined; if (look) return look; }
		return undefined;
	};
	for (const { args } of all('MATERIALDEFINITIONREPRESENTATION')) { const look = list(args[2]).map((r) => lookIn(r)).find((l) => l), to = get(args[3]); if (look && to) stuff.set(to.id, look); }
	const coats = new Map<number, Look>();
	for (const { args } of all('RELASSOCIATESMATERIAL')) { const look = madeOf(args[5]); if (look) for (const o of list(args[4])) coats.set((o as Ref).id, look); }

	const need = async (): Promise<typeof import('./csg.ts')> => import('./csg.ts');
	/** How big something is, and its middle. */
	const reach = (s: Solid): { o: V3; far: number } => { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const p of s.points) p.forEach((x, k) => { (lo[k] = Math.min(lo[k]!, x)), (hi[k] = Math.max(hi[k]!, x)); }); return { o: lo.map((x, k) => (x + hi[k]!) / 2) as V3, far: Math.hypot(...lo.map((x, k) => hi[k]! - x)) || 1 }; };
	/** All that is on one side of a plane, as far as `other` reaches. */
	const half = (t: Thing, other: Solid): Solid => {
		const f = exact.frame(get(t.args[0])?.args[0]), { o, far } = reach(other), z = t.args[1] === '.F.' ? f.z : along([0, 0, 0], f.z, -1);
		if (t.type === 'POLYGONALBOUNDEDHALFSPACE') {
			// A prism of its outline, from the plane on.
			const p = matrix(t.args[2]), up = by(p)([0, 0, 1]), way = unit(along(up, by(p)([0, 0, 0]), -1)), lean = dot(way, f.z), big = (far + Math.hypot(...along(o, f.o, -1))) * 2;
			if (Math.abs(lean) > 1e-6) { const d = dot(way, z) > 0 ? big : -big, on = (q: V3): V3 => { const r = by(p)(q); return along(r, way, dot(along(f.o, r, -1), f.z) / lean); }; return sweep([[flatCurve(t.args[3])]], [on, (q) => along(on(q), way, d)]); }
		}
		const mid = along(o, f.z, dot(along(f.o, o, -1), f.z)), g = frame(mid, z), on = (h: number): Way => ([x, y]) => along(along(along(mid, g.x, x), g.y, y), g.z, h);
		return sweep([[box(far * 4, far * 4)]], [on(0), on(far * 4)]);
	};
	const solids = new Map<number, Promise<Body[]>>(), solid = (v: Value): Promise<Body[]> => {
		const t = get(v);
		if (!t) return Promise.resolve([]);
		let own = solids.get(t.id);
		if (!own) solids.set(t.id, (own = plainSolid(t).then((all) => { const look = looks.get(t.id); return look ? all.map((b) => ({ look, solid: b.solid })) : all; })));
		return own;
	};
	const plainSolid = async (t: Thing): Promise<Body[]> => {
		const a = t.args, one = (s: Solid, way: Way = (p) => p): Body[] => (s.tris.length ? [{ solid: moved(s, way), look: undefined }] : []), at = (): Way => by(matrix(a[1])), n = (i: number): number => num(a[i]);
		switch (t.type) {
			case 'EXTRUDEDAREASOLID': case 'EXTRUDEDAREASOLIDTAPERED': {
				const d = along([0, 0, 0], unit(exact.point(a[2])), n(3)), low = profiles(a[0]);
				if (t.type.endsWith('TAPERED')) {
					const high = profiles(a[4]).flat(2), flat = low.flat(2);
					// From each point of the one outline to that of the other.
					if (high.length === flat.length) { let i = 0; const next = new Map(flat.map((p) => [p.join(), high[i++]!])); return one(sweep(low, [(p) => p, (p) => along(next.get(p.join()) ?? p, d, 1)]), at()); }
				}
				return one(sweep(low, [(p) => p, lift(d)]), at());
			}
			case 'REVOLVEDAREASOLID': {
				const [o, z] = [exact.point(get(a[2])!.args[0]), unit(exact.point(get(a[2])!.args[1]))], sweepOf = n(3) * angle, full = Math.abs(sweepOf) > 6.283, steps = turnsOf(sweepOf);
				return one(sweep(profiles(a[0]), Array.from({ length: full ? steps : steps + 1 }, (_, i): Way => { const r = (sweepOf * i) / steps; return (p) => { const d = along(p, o, -1), up = dot(d, z), flat = along(d, z, -up); return along(along(along(o, z, up), flat, Math.cos(r)), cross(z, flat), Math.sin(r)); }; }), full), at());
			}
			case 'SWEPTDISKSOLID': case 'SWEPTDISKSOLIDPOLYGONAL': return one(carry([[ring(n(1)), ...(n(2) > 0 ? [ring(n(2))] : [])]], exact.curve(a[0])));
			case 'SURFACECURVESWEPTAREASOLID': case 'FIXEDREFERENCESWEPTAREASOLID': {
				// The outline's X goes with the surface that the line is on.
				const on = get(a[5]), side = on?.type === 'DIRECTION' ? unit(exact.point(a[5])) : on?.type === 'PLANE' ? exact.frame(on.args[0]).z : on?.type === 'SURFACEOFLINEAREXTRUSION' ? unit(exact.point(on.args[2])) : undefined;
				return one(carry(profiles(a[0]), exact.curve(a[2]), side), at());
			}
			case 'FACETEDBREP': case 'FACETEDBREPWITHVOIDS': return [a[0], ...list(a[1])].flatMap((s, i) => one(i ? shell(s) : outward(shell(s))));
			case 'ADVANCEDBREP': case 'ADVANCEDBREPWITHVOIDS': return one(outward([a[0], ...list(a[1])].map(shell).reduce(joined)));
			case 'SHELLBASEDSURFACEMODEL': case 'FACEBASEDSURFACEMODEL': return list(a[0]).flatMap((s) => one(shell(s)));
			case 'CLOSEDSHELL': case 'OPENSHELL': case 'CONNECTEDFACESET': return one(shell(new Ref(t.id)));
			case 'TRIANGULATEDFACESET': case 'POLYGONALFACESET': {
				const points = list(get(a[0])?.args[0]).map((p) => list(p).map((x) => num(x)) as V3), used = list(a[t.type[0] === 'T' ? 4 : 3]), i = (v2: Value): number => (used.length ? num(used[num(v2) - 1]) : num(v2)) - 1;
				if (t.type[0] === 'T') return one({ points, tris: list(a[3]).flatMap((tri) => list(tri).map(i)) });
				const out: Solid = { points: [], tris: [] };
				for (const f of list(a[2])) { const { args } = get(f)!; fill([args[0]!, ...list(args[1])].map((l) => list(l).map((x) => points[i(x)]!)), out); }
				return one(out);
			}
			case 'BOOLEANRESULT': case 'BOOLEANCLIPPINGRESULT': {
				const first = await solid(a[1]), second = get(a[2])!;
				if (a[0] === '.UNION.') return [...first, ...(await solid(a[2]))];
				const { carve } = await need(), out: Body[] = [], others = /HALFSPACE/.test(second.type) ? undefined : await solid(a[2]);
				for (const { solid: s, look } of first) { let left = s; for (const o of others?.map((b) => b.solid) ?? [half(second, s)]) if (left.tris.length) left = carve(left, o, a[0] === '.INTERSECTION.'); if (left.tris.length) out.push({ solid: left, look }); }
				return out;
			}
			case 'CSGSOLID': return solid(a[0]);
			case 'BLOCK': return one(sweep([[[[0, 0, 0], [n(1), 0, 0], [n(1), n(2), 0], [0, n(2), 0]]]], [(p) => p, lift([0, 0, n(3)])]), by(matrix(a[0])));
			case 'RECTANGULARPYRAMID': return one(sweep([[[[0, 0, 0], [n(1), 0, 0], [n(1), n(2), 0], [0, n(2), 0]]]], [(p) => p, () => [n(1) / 2, n(2) / 2, n(3)]]), by(matrix(a[0])));
			case 'RIGHTCIRCULARCYLINDER': return one(sweep([[ring(n(2))]], [(p) => p, lift([0, 0, n(1)])]), by(matrix(a[0])));
			case 'RIGHTCIRCULARCONE': return one(sweep([[ring(n(2))]], [(p) => p, () => [0, 0, n(1)]]), by(matrix(a[0])));
			case 'SPHERE': return one(sweep([[ring(n(1))]], Array.from({ length: 17 }, (_, i): Way => { const r = (i / 16 - 0.5) * Math.PI; return ([x, y]) => [x * Math.cos(r), y * Math.cos(r), n(1) * Math.sin(r)]; })), by(matrix(a[0])));
			default:
				if (!/CURVE|LINE$|SET$|POINT|BOUNDINGBOX|^TEXT|PLANE$|AXIS|SEGMENT/.test(t.type)) warn(`shapes of the type ${t.type} are left out`);
				return [];
		}
	};
	const joined = (a: Solid, b: Solid): Solid => ({ points: [...a.points, ...b.points], tris: [...a.tris, ...b.tris.map((i) => i + a.points.length)] });
	const shell = (v: Value): Solid => {
		const out: Solid = { points: [], tris: [] }, own = get(v);
		if (own && /^ORIENTED/.test(own.type)) { const s = shell(own.args[2]); if (own.args[3] === '.F.') s.tris.reverse(); return s; }
		const exactly: Ref[] = [];
		for (const f of list(own?.args[0])) {
			const face = get(f), bounds = list(face?.args[0]).flatMap((b) => get(b) ?? []).sort((a, b) => +(b.type === 'FACEOUTERBOUND') - +(a.type === 'FACEOUTERBOUND')).map((b) => b.args);
			if (face?.args[1] !== undefined || bounds.some((b) => get(b[0])?.type !== 'POLYLOOP')) { exactly.push(f as Ref); continue; }
			// The one around comes first.
			const loops = bounds.map((b) => { const l = list(get(b[0])!.args[0]).map(exact.point); return b[1] === '.F.' ? l.reverse() : l; });
			fill(loops, out);
		}
		if (exactly.length) curved?.addFaces(exactly, out, exact, things, () => angle, warn);
		return out;
	};
	const shown = new Map<number, Promise<Shown>>(), show = (rep: Thing): Promise<Shown> => {
		let own = shown.get(rep.id);
		if (!own) shown.set(rep.id, (own = (async () => {
			const out: Shown = { bodies: [], within: [] };
			for (const v of list(rep.args[3])) {
				const t = get(v);
				if (t?.type === 'MAPPEDITEM') { const from = get(t.args[0]), what = get(from?.args[1]); if (what) out.within.push({ rep: what, matrix: times(operator(t.args[1]), undone(matrix(from!.args[0]))), look: looks.get(t.id) }); }
				else out.bodies.push(...(await solid(v)));
			}
			return out;
		})()));
		return own;
	};
	/** All of it in one place, as cutting needs. */
	const gather = async (rep: Thing, m: Mat4, over?: Look, depth = 0): Promise<Body[]> => {
		const { bodies, within } = await show(rep), out = bodies.map(({ solid: s, look }) => ({ solid: moved(s, by(m)), look: look ?? over }));
		if (depth < 9) for (const w of within) out.push(...(await gather(w.rep, times(m, w.matrix), w.look ?? over, depth + 1)));
		return out;
	};
	const made = new Map<string, ModelMaterial>(), materialOf = (look: Look = [0.7, 0.7, 0.68, 1]): ModelMaterial => {
		const key = look.join(), data: Partial<MaterialData> = { baseColor: [...look], roughness: 0.7, doubleSided: true, ...(look[3] < 1 ? { alphaMode: 'blend' as const } : {}) };
		let m = made.get(key);
		if (!m) made.set(key, (m = { name: `color ${made.size + 1}`, data }));
		return m;
	};
	/** One mesh for each color, round where faces nearly go on straight. */
	const draw = (bodies: readonly Body[]): { geometry: GeometryData; look: Look | undefined }[] => {
		const parts = new Map<string, { look: Look | undefined; all: Solid[] }>();
		for (const { solid: s, look } of bodies) { const key = look?.join() ?? '', part = parts.get(key); part ? part.all.push(s) : parts.set(key, { look, all: [s] }); }
		return [...parts.values()].flatMap(({ look, all }) => shade(all).map((made) => ({ geometry: grown(made), look })));
	};
	const drawn = new Map<number, ReturnType<typeof draw>>(), put = async (rep: Thing, node: SceneNode, over?: Look, depth = 0): Promise<void> => {
		const { bodies, within } = await show(rep);
		let own = drawn.get(rep.id);
		if (!own) drawn.set(rep.id, (own = draw(bodies)));
		for (const { geometry, look } of own) meshes.push({ node, geometry, material: materialOf(look ?? over) });
		if (depth < 9) for (const w of within) { const child = place(new SceneNode({ name: node.name }), w.matrix); node.add(child); await put(w.rep, child, w.look ?? over, depth + 1); }
	};

	// What has a shape, and what each is a part of.
	const parents = new Map<number, number>(), holes = new Map<number, Thing[]>(), nodes = new Map<number, { node: SceneNode; at: Mat4 }>();
	for (const { args } of all('RELAGGREGATES', 'RELNESTS')) for (const c of list(args[5])) parents.set((c as Ref).id, (args[4] as Ref).id);
	for (const { args } of all('RELCONTAINEDINSPATIALSTRUCTURE')) for (const c of list(args[4])) parents.set((c as Ref).id, (args[5] as Ref).id);
	for (const { args } of all('RELVOIDSELEMENT')) { const to = (args[4] as Ref).id, hole = get(args[5]); if (hole) (holes.get(to) ?? holes.set(to, []).get(to)!).push(hole); }
	const nodeOf = (id: number, depth = 0): { node: SceneNode; at: Mat4 } => {
		let own = nodes.get(id);
		if (own) return own;
		const t = get(new Ref(id))!, up = parents.get(id), over = up !== undefined && depth < 50 ? nodeOf(up, depth + 1) : { node: root, at: SAME }, at = get(t.args[5])?.type === 'LOCALPLACEMENT' ? world(t.args[5]) : over.at;
		nodes.set(id, (own = { node: place(new SceneNode({ name: text(t.args[2]) || t.type.toLowerCase() }), times(undone(over.at), at)), at }));
		over.node.add(own.node);
		return own;
	};
	const bodiesOf = (t: Thing): Thing[] => list(get(t.args[6])?.args[2]).flatMap((r) => { const rep = get(r); return rep && !FLAT.test(text(rep.args[1])) ? [rep] : []; });
	const products = things.kinds().filter((k) => !HIDDEN.test(k)).flatMap((k) => { const own = all(k); return own.slice(0, 20).some((t) => get(t.args[6])?.type === 'PRODUCTDEFINITIONSHAPE') ? own : []; });
	for (const t of products) {
		const reps = bodiesOf(t);
		if (!reps.length) continue;
		const { node, at } = nodeOf(t.id), coat = coats.get(t.id), cuts = holes.get(t.id);
		if (!cuts) { for (const rep of reps) await put(rep, node, coat); continue; }
		const { carve } = await need(), tools: Solid[] = [], bodies: Body[] = [];
		for (const hole of cuts) for (const rep of bodiesOf(hole)) tools.push(...(await gather(rep, times(undone(at), world(hole.args[5])))).map((b) => b.solid));
		for (const rep of reps) for (const b of await gather(rep, SAME, coat)) { let left = b.solid; for (const tool of tools) if (left.tris.length) left = carve(left, tool); bodies.push({ solid: left, look: b.look }); }
		for (const { geometry, look } of draw(bodies)) meshes.push({ node, geometry, material: materialOf(look) });
	}
	if (!meshes.length) warn('the IFC file has nothing in it to show');
	return { root, meshes, up: 'z', meters };
};
