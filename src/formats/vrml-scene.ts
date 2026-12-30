// What VRML and X3D files say, once they are read, as nodes and meshes.
import type { KeyframeTrack } from '../animation/index.ts';
import { SceneNode, type GeometryData, type MaterialData, type NodeAttachment } from '../core/index.ts';
import { quatFromAxisAngle, type Quat } from '../math/index.ts';
import { creased } from './creases.ts';
import { linear, looseGeometry, makeFaces, type Layer } from './faces.ts';
import type { MapKey, Model, ModelMap, ModelMaterial, ModelMesh } from './load.ts';
import { clipOf } from './pose.ts';

/** @internal A node of the file, and its fields: always lists, of numbers, strings, yes or no, or nodes. */
export interface Thing {
	readonly type: string;
	readonly fields: Record<string, Field>;
}
/** @internal */
export type Field = readonly (number | string | boolean | Thing)[];
/** @internal An event of one node that sets a field of another. */
export type Route = readonly [from: Thing, event: string, to: Thing, field: string];
type Triple = [number, number, number];

const isThing = (x: unknown): x is Thing => !!x && typeof x === 'object';
const numbersOf = (t: Thing | undefined, name: string, or: readonly number[] = []): readonly number[] => { const f = t?.fields[name]; return f?.length && typeof f[0] === 'number' ? (f as readonly number[]) : or; };
const nodesOf = (t: Thing | undefined, ...names: string[]): Thing[] => names.flatMap((name) => (t?.fields[name] ?? []).filter(isThing));
const flag = (t: Thing, name: string, or = true): boolean => (t.fields[name]?.[0] as boolean | undefined) ?? or;
const cross = (a: readonly number[], b: readonly number[]): Triple => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const unit = (a: readonly number[]): Triple => { const n = Math.hypot(...a) || 1; return a.map((x) => x / n) as Triple; };
const turn = ([x = 0, y = 0, z = 1, a = 0]: readonly number[]): Quat => quatFromAxisAngle([0, 0, 0, 1], unit([x, y, z]), a);
/** Lists that -1 ends, as one list and how long each was. */
const cut = (list: readonly number[]): { sizes: number[]; corners: number[] } => {
	const sizes: number[] = [], corners: number[] = [];
	let n = 0;
	for (const i of list) if (i < 0) n && sizes.push(n), (n = 0); else corners.push(i), n++;
	if (n) sizes.push(n);
	return { sizes, corners };
};

/** @internal */
export async function sceneOf(top: readonly Thing[], routes: readonly Route[], warn: (message: string) => void): Promise<Model> {
	const root = new SceneNode(), meshes: ModelMesh[] = [], made = new Map<Thing, { node: SceneNode; center: readonly number[] }[]>(), shapes = new Map<Thing, GeometryData | undefined>(), looks = new Map<Thing | undefined, Map<boolean, ModelMaterial | undefined>>();
	const has = (t: Thing, what: RegExp, seen: Set<Thing>): boolean => { if (seen.has(t)) return false; seen.add(t); return what.test(t.type) || Object.values(t.fields).some((f) => f.some((x) => isThing(x) && has(x, what, seen))); }, seen = new Set<Thing>();
	const round = top.some((t) => has(t, /^(Box|Cone|Cylinder|Sphere)$/, seen)) ? (await import('./usd-shapes.ts')).shapeOf : undefined;

	/** Each corner's, face's or point's own color, as the file lays them out. */
	const colorsOf = (g: Thing, index: readonly number[], perVertex = flag(g, 'colorPerVertex')): Layer | undefined => {
		const [color] = nodesOf(g, 'color'), rgb = numbersOf(color, 'color'), own = numbersOf(g, 'colorIndex'), list = perVertex ? cut(own).corners : own, size = color?.type === 'ColorRGBA' ? 4 : 3;
		return rgb.length ? { data: rgb.map((c, i) => (i % size < 3 ? linear(c) : c)), size, at: (corner, _, face) => (perVertex ? (list.length ? list[corner]! : index[corner]!) : list.length ? list[face]! : face) } : undefined;
	};
	const facesOf = (g: Thing, points: readonly number[], index: readonly number[], { uv, normals, colors }: { uv?: Layer | undefined; normals?: Layer | undefined; colors?: Layer | undefined } = {}): GeometryData | undefined => {
		const { sizes, corners } = cut(index), flip = !flag(g, 'ccw'), bend = numbersOf(g, 'creaseAngle', [0])[0]!;
		const soft = normals ?? (bend ? creased(points, corners, sizes, bend) : undefined);
		return makeFaces({ points, sizes, corners, normals: soft && !normals && flip ? { ...soft, data: Float32Array.from(soft.data, (x) => -x) } : soft, uvs: uv ? [uv] : [], colors, smooth: () => 0, flip })[0]?.geometry;
	};
	/** A picture laid flat over all of it: along its longest side, then the next. */
	const spread = (points: readonly number[]): Layer => {
		const low = [0, 1, 2].map((k) => points.reduce((m, x, i) => (i % 3 === k ? Math.min(m, x) : m), Infinity)), size = [0, 1, 2].map((k) => points.reduce((m, x, i) => (i % 3 === k ? Math.max(m, x) : m), -Infinity) - low[k]!), [s, t] = [0, 1, 2].sort((a, b) => size[b]! - size[a]!) as Triple;
		return { size: 2, data: Array.from({ length: (points.length / 3) * 2 }, (_, i) => { const k = i & 1 ? t : s; return (points[(i >> 1) * 3 + k]! - low[k]!) / (size[s]! || 1); }) };
	};
	const gridOf = (g: Thing): GeometryData | undefined => {
		const one = (name: string, or: number): number => numbersOf(g, name, [or])[0]!, w = one('xDimension', 0), d = one('zDimension', 0), high = numbersOf(g, 'height'), points: number[] = [], uv: number[] = [], index: number[] = [];
		for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
			const o = z * w + x;
			points.push(x * one('xSpacing', 1), high[o] ?? 0, z * one('zSpacing', 1));
			uv.push(x / (w - 1), z / (d - 1));
			if (x && z) index.push(o - w - 1, o - 1, o, o - w, -1);
		}
		const own = numbersOf(nodesOf(g, 'texCoord')[0], 'point'), normal = numbersOf(nodesOf(g, 'normal')[0], 'vector'), each = flag(g, 'normalPerVertex');
		return facesOf(g, points, index, { uv: { data: own.length ? own : uv, size: 2 }, normals: normal.length ? { data: normal, size: 3, at: (_, p, f) => (each ? p : f) } : undefined, colors: colorsOf(g, cut(index).corners) });
	};
	/** A cross-section, turned and scaled at each point of a spine, and the skin between them. */
	const extruded = (g: Thing): GeometryData | undefined => {
		const section = numbersOf(g, 'crossSection', [1, 1, 1, -1, -1, -1, -1, 1, 1, 1]), line = numbersOf(g, 'spine', [0, 0, 0, 0, 1, 0]), sizes = numbersOf(g, 'scale', [1, 1]), turns = numbersOf(g, 'orientation', [0, 0, 1, 0]), n = line.length / 3, m = section.length / 2;
		const at = (i: number): Triple => [line[i * 3]!, line[i * 3 + 1]!, line[i * 3 + 2]!], less = (a: Triple, b: Triple): Triple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], long = (a: readonly number[]): boolean => Math.hypot(...a) > 1e-9;
		const loop = n > 2 && !long(less(at(0), at(n - 1))), before = (i: number): number => (i ? i - 1 : loop ? n - 2 : 0), after = (i: number): number => (i < n - 1 ? i + 1 : loop ? 1 : n - 1);
		const ys = Array.from({ length: n }, (_, i) => unit(less(at(after(i)), at(before(i))))), sides = Array.from({ length: n }, (_, i) => cross(less(at(after(i)), at(i)), less(at(before(i)), at(i))));
		if (!loop && n > 2) (sides[0] = sides[1]!), (sides[n - 1] = sides[n - 2]!);
		const first = sides.find(long), points: number[] = [], uv: number[] = [], index: number[] = [];
		// A straight one turns from upright the shortest way.
		const [sx, sy, sz] = ys[0]!, flatly = Math.hypot(sx, sz);
		let z: Triple = first ? unit(first) : flatly < 1e-9 ? [0, 0, 1] : ((a, c) => [a * (c - 1), -sz, c + (1 - c) * (sx / flatly) ** 2] as Triple)((sx * sz) / flatly ** 2, sy);
		for (let i = 0; i < n; i++) {
			// Where the spine runs straight it keeps the last one; and it doesn't turn over at a bend the other way.
			let to: Triple = long(sides[i]!) ? unit(sides[i]!) : z;
			if (to[0] * z[0] + to[1] * z[1] + to[2] * z[2] < 0) to = to.map((c) => -c) as Triple;
			z = to;
			const y = ys[i]!, x = unit(cross(y, z)), k = Math.min(i, sizes.length / 2 - 1) * 2, o = Math.min(i, turns.length / 4 - 1) * 4, q = turn(turns.slice(o, o + 4)), p = at(i);
			for (let j = 0; j < m; j++) {
				const v = [section[j * 2]! * sizes[k]!, 0, section[j * 2 + 1]! * sizes[k + 1]!], c = cross(q, v).map((a) => 2 * a), d = cross(q, c), r = v.map((a, e) => a + q[3] * c[e]! + d[e]!);
				points.push(...[0, 1, 2].map((e) => p[e]! + x[e]! * r[0]! + y[e]! * r[1]! + z[e]! * r[2]!));
				uv.push(j / (m - 1), i / (n - 1));
				if (i && j) index.push((i - 1) * m + j - 1, (i - 1) * m + j, i * m + j, i * m + j - 1, -1);
			}
		}
		const shut = section[0] === section[m * 2 - 2] && section[1] === section[m * 2 - 1] ? m - 1 : m, ends = Array.from({ length: shut }, (_, j) => j);
		if (flag(g, 'endCap')) index.push(...ends.map((j) => (n - 1) * m + j), -1);
		if (flag(g, 'beginCap')) index.push(...ends.reverse(), -1);
		return facesOf(g, points, index, { uv: { data: uv, size: 2 } });
	};
	const shapeOf = (g: Thing): GeometryData | undefined => {
		const points = numbersOf(nodesOf(g, 'coord')[0], 'point'), index = numbersOf(g, 'coordIndex');
		if (g.type === 'IndexedFaceSet' || /^(Indexed)?TriangleSet$/.test(g.type)) {
			const list = g.type === 'IndexedFaceSet' ? index : (g.type === 'TriangleSet' ? points.filter((_, i) => i % 3 === 0).map((_, i) => i) : numbersOf(g, 'index')).flatMap((p, i) => (i % 3 === 2 ? [p, -1] : [p])), { corners } = cut(list);
			const uv = numbersOf(nodesOf(g, 'texCoord')[0], 'point'), uvAt = cut(numbersOf(g, 'texCoordIndex')).corners, normal = numbersOf(nodesOf(g, 'normal')[0], 'vector'), each = flag(g, 'normalPerVertex'), own = numbersOf(g, 'normalIndex'), normalAt = each ? cut(own).corners : own;
			return facesOf(g, points, list, {
				uv: uv.length ? { data: uv, size: 2, at: (corner) => (uvAt.length ? uvAt[corner]! : corners[corner]!) } : points.length ? spread(points) : undefined, colors: colorsOf(g, corners),
				normals: normal.length ? { data: normal, size: 3, at: (corner, point, face) => (normalAt.length ? normalAt[each ? corner : face]! : each ? point : face) } : undefined,
			});
		}
		if (g.type === 'IndexedLineSet' || g.type === 'PointSet') {
			const loose = g.type === 'PointSet', { sizes, corners } = cut(index), colors = colorsOf(g, corners), at: number[] = [], paint: number[] = [], lines: number[] = [];
			const add = (point: number, corner: number, line: number): void => { at.push(...points.slice(point * 3, point * 3 + 3)); if (colors) { const o = (loose ? point : colors.at!(corner, point, line)) * colors.size; paint.push(...[0, 1, 2, 3].map((k) => (k < colors.size ? colors.data[o + k]! : 1))); } };
			if (loose) for (let i = 0; i < points.length / 3; i++) add(i, i, 0);
			else sizes.reduce((first, n, line) => { for (let k = 0; k < n; k++) { add(corners[first + k]!, first + k, line); if (k) lines.push(first + k - 1, first + k); } return first + n; }, 0);
			return at.length ? looseGeometry(loose ? 'points' : 'lines', new Float32Array(at), paint.length ? new Float32Array(paint) : undefined, loose ? undefined : lines) : undefined;
		}
		if (g.type === 'ElevationGrid') return gridOf(g);
		if (g.type === 'Extrusion') return extruded(g);
		const one = (name: string, or: number): number => numbersOf(g, name, [or])[0]!, box = numbersOf(g, 'size', [2, 2, 2]), made = round?.(g.type === 'Box' ? 'Cube' : g.type, (name, or) => (name === 'height' ? one(name, 2) : g.type === 'Cone' && name === 'radius' ? one('bottomRadius', 1) : g.type === 'Box' ? 2 : one(name, or)), 'Y');
		if (!made) return void warn(`the VRML shape ${g.type} is left out`);
		if (g.type === 'Box') made.points = made.points.map((x, i) => (x * box[i % 3]!) / 2);
		const open = (g.type === 'Cylinder' || g.type === 'Cone') && ['side', 'bottom', 'top'].map((name) => !flag(g, name)), starts = made.sizes.map(((sum) => (n: number) => (sum += n) - n)(0)), tall = g.type === 'Sphere' ? one('radius', 1) : one('height', 2) / 2;
		// A picture goes once around, or once over each flat side.
		const uvs = made.sizes.flatMap((n, f) => {
			let first: number | undefined;
			return Array.from({ length: n }, (_, k) => {
				const o = (starts[f]! + k) * 3, [x, y, z] = [made.points[o]!, made.points[o + 1]!, made.points[o + 2]!], [nx, ny, nz] = [made.normals[o]!, made.normals[o + 1]!, made.normals[o + 2]!], r = g.type === 'Cone' ? one('bottomRadius', 1) : one('radius', 1);
				if (g.type === 'Box') return Math.abs(ny) > 0.5 ? [x / box[0]! + 0.5, 0.5 - (Math.sign(ny) * z) / box[2]!] : [(Math.abs(nx) > 0.5 ? (-Math.sign(nx) * z) / box[2]! : (Math.sign(nz) * x) / box[0]!) + 0.5, y / box[1]! + 0.5];
				if (g.type !== 'Sphere' && Math.abs(ny) > 0.99) return [x / r / 2 + 0.5, 0.5 - (Math.sign(ny) * z) / r / 2];
				let u = Math.atan2(-nx, -nz) / (2 * Math.PI) * -1 + 0.5;
				if (first === undefined) first = u;
				else if (Math.abs(u - first) > 0.5) u += u < first ? 1 : -1;
				return [u, g.type === 'Sphere' ? Math.asin(Math.max(-1, Math.min(1, y / tall))) / Math.PI + 0.5 : y / tall / 2 + 0.5];
			});
		}).flat();
		return makeFaces({ ...made, normals: { data: made.normals, size: 3 }, uvs: [{ data: uvs, size: 2 }], group: open ? (face) => { const y = made.normals[starts[face]! * 3 + 1]!; return open[y < -0.99 ? 1 : y > 0.99 ? 2 : 0] ? -1 : 0; } : undefined })[0]?.geometry;
	};
	const lookOf = (appearance: Thing | undefined, doubleSided: boolean): ModelMaterial => {
		const [m] = nodesOf(appearance, 'material'), [picture] = nodesOf(appearance, 'texture'), [moved] = nodesOf(appearance, 'textureTransform'), glow = numbersOf(m, 'emissiveColor', [0, 0, 0]).map(linear) as Triple, alpha = 1 - numbersOf(m, 'transparency', [0])[0]!, maps: Partial<Record<MapKey, ModelMap>> = {};
		const data: { -readonly [K in keyof MaterialData]?: MaterialData[K] } = { roughness: Math.sqrt(2 / (numbersOf(m, 'shininess', [0.2])[0]! * 128 + 2)), doubleSided };
		let color = numbersOf(m, 'diffuseColor', [0.8, 0.8, 0.8]).map(linear);
		if (picture) {
			const clamp = !flag(picture, 'repeatS') || !flag(picture, 'repeatT'), [w = 0, h = 0, parts = 0, ...image] = numbersOf(picture, 'image'), file = (picture.fields['url'] ?? []).find((u) => typeof u === 'string');
			const [cx, cy] = numbersOf(moved, 'center', [0, 0]), [sx, sy] = numbersOf(moved, 'scale', [1, 1]), [tx, ty] = numbersOf(moved, 'translation', [0, 0]), a = numbersOf(moved, 'rotation', [0])[0]!, [c, s] = [Math.cos(a), Math.sin(a)];
			// Moved, turned, then scaled, around its center; and V's run up there, and down here.
			const A = c! * sx!, B = s! * sy!, C = -s! * sx!, D = c! * sy!, ox = (c! * (tx! - cx!) - s! * (ty! - cy!)) * sx! + cx!, oy = (s! * (tx! - cx!) + c! * (ty! - cy!)) * sy! + cy!;
			const transform = moved && { matrix: [A, -B, -C, D, C + ox, 1 - D - oy] as const };
			// One that has colors takes the place of the material's.
			if (file || parts > 2) color = [1, 1, 1];
			if (file) maps.baseColorTexture = { file: file as string, clamp, transform };
			else if (w && h) {
				const rgba = new Uint8Array(w * h * 4);
				image.forEach((v, i) => { const o = ((h - 1 - Math.floor(i / w)) * w + (i % w)) * 4, byte = (k: number): number => (v >>> (k * 8)) & 255; rgba.set(parts > 2 ? [byte(parts - 1), byte(parts - 2), byte(parts - 3), parts > 3 ? byte(0) : 255] : [byte(parts - 1), byte(parts - 1), byte(parts - 1), parts > 1 ? byte(0) : 255], o); });
				maps.baseColorTexture = { file: 'a picture of its own', clamp, transform, pixels: { width: w, height: h, data: rgba, format: 'rgba8unorm' } };
				if (parts === 2 || parts === 4) data.alphaMode = 'blend';
			}
		}
		if (!m) return { name: 'plain', data: { ...data, baseColor: [1, 1, 1, 1] }, maps, unlit: true };
		data.baseColor = [color[0]!, color[1]!, color[2]!, picture && numbersOf(picture, 'image')[2] === 4 ? 1 : alpha];
		if (alpha < 1) data.alphaMode = 'blend';
		if (glow.some((x) => x)) data.emissiveFactor = glow;
		return { name: 'material', data, maps };
	};
	const show = (t: Thing, parent: SceneNode): void => {
		const [g] = nodesOf(t, 'geometry'), [appearance] = nodesOf(t, 'appearance');
		if (!g) return;
		if (!shapes.has(g)) shapes.set(g, shapeOf(g));
		const geometry = shapes.get(g), both = !flag(g, 'solid');
		if (!geometry) return;
		const by = looks.get(appearance) ?? new Map<boolean, ModelMaterial>(), [m] = nodesOf(appearance, 'material');
		looks.set(appearance, by);
		let material = by.get(both);
		if (!material) by.set(both, (material = lookOf(appearance, both)));
		// Lines and points shine by themselves. Colors of their own take the material's place.
		if (geometry.topology) material = { ...material, data: { baseColor: geometry.colors ? [1, 1, 1, 1] : [...(numbersOf(m, 'emissiveColor', [m ? 0 : 1, m ? 0 : 1, m ? 0 : 1]).map(linear) as Triple), material.data.baseColor![3]], ...(material.data.alphaMode ? { alphaMode: material.data.alphaMode } : {}) } };
		else if (geometry.colors && material.data.baseColor) material = { ...material, data: { ...material.data, baseColor: [1, 1, 1, material.data.baseColor[3]] } };
		const node = new SceneNode();
		parent.add(node);
		meshes.push({ node, geometry, material });
	};
	const build = (t: Thing, parent: SceneNode, depth = 0): void => {
		const { type } = t, node = new SceneNode(), one = (name: string, or: number): number => numbersOf(t, name, [or])[0]!, three = (name: string, or: Triple): Triple => numbersOf(t, name, or).slice(0, 3) as Triple;
		if (depth > 64) return;
		if (type === 'Shape') return show(t, parent);
		if (/Light$/.test(type)) {
			if (!flag(t, 'on')) return;
			const color = three('color', [1, 1, 1]).map(linear) as Triple, intensity = one('intensity', 1) * Math.PI, [c = 1, l = 0, q = 0] = numbersOf(t, 'attenuation', [1, 0, 0]), reach = { intensity: intensity / (q || l || c || 1), decay: q ? 2 : l ? 1 : 0, range: one('radius', 100) }, direction = three('direction', [0, 0, -1]), angle = Math.min(one('cutOffAngle', 0.785398), 1.55);
			node.setPosition(...three('location', [0, 0, 0])).attach(type === 'DirectionalLight' ? { kind: 'directional-light', color, intensity, direction, castShadow: false } : type === 'SpotLight' ? { kind: 'spot-light', color, ...reach, direction, castShadow: false, angle, penumbra: Math.max(0, 1 - one('beamWidth', 1.570796) / angle) } : ({ kind: 'point-light', color, ...reach } satisfies NodeAttachment));
			parent.add(node);
		} else if (type === 'Viewpoint') {
			node.name = `${t.fields['description']?.[0] ?? 'Viewpoint'}`;
			node.setPosition(...three('position', [0, 0, 10])).setQuaternion(...turn(numbersOf(t, 'orientation', [0, 0, 1, 0]))).attach({ kind: 'camera', near: 0.1, far: 10000, reverseZ: true, fovRad: one('fieldOfView', 0.785398) });
			parent.add(node);
		} else if (type === 'Inline') warn(`the file ${t.fields['url']?.[0]} that this one takes in is left out`);
		else {
			const kids = type === 'Switch' ? nodesOf(t, 'choice', 'children').slice(one('whichChoice', -1) < 0 ? Infinity : one('whichChoice', -1)).slice(0, 1) : type === 'LOD' ? nodesOf(t, 'level', 'children').slice(0, 1) : nodesOf(t, 'children');
			if (!kids.length) return;
			parent.add(node);
			let under = node;
			if (type === 'Transform') {
				const center = three('center', [0, 0, 0]), move = three('translation', [0, 0, 0]), size = three('scale', [1, 1, 1]), tilt = numbersOf(t, 'scaleOrientation', [0, 0, 1, 0]), step = (): SceneNode => { const next = new SceneNode(); under.add(next); return (under = next); };
				node.setPosition(move[0] + center[0], move[1] + center[1], move[2] + center[2]).setQuaternion(...turn(numbersOf(t, 'rotation', [0, 0, 1, 0])));
				if (tilt[3] && !(size[0] === size[1] && size[1] === size[2])) {
					const q = turn(tilt);
					step().setQuaternion(...q).setScale(...size);
					step().setQuaternion(-q[0], -q[1], -q[2], q[3]);
				} else node.setScale(...size);
				if (center.some((x) => x)) step().setPosition(-center[0], -center[1], -center[2]);
				made.set(t, [...(made.get(t) ?? []), { node, center }]);
			}
			for (const kid of kids) build(kid, under, depth + 1);
		}
	};
	top.forEach((t) => build(t, root));

	// A clock moves a fraction, an interpolator makes that a place, and a node goes there.
	const tracks = routes.flatMap(([from, event, to, field]): KeyframeTrack[] => {
		const [clock] = routes.filter(([c, , i]) => i === from && c.type === 'TimeSensor').map(([c]) => c), path = ({ translation: 'translation', rotation: 'rotation', scale: 'scale' } as const)[field.replace('set_', '').replace('_changed', '')], key = numbersOf(from, 'key'), values = numbersOf(from, 'keyValue');
		if (!clock || !path || !/^value/.test(event) || !key.length) return [];
		return (made.get(to) ?? []).map(({ node, center }) => ({
			target: node, path, times: Float32Array.from(key, (k) => k * numbersOf(clock, 'cycleInterval', [1])[0]!), interpolation: 'LINEAR' as const,
			values: Float32Array.from(path === 'rotation' ? key.flatMap((_, i) => turn(values.slice(i * 4, i * 4 + 4))) : values.map((x, i) => (path === 'translation' ? x + center[i % 3]! : x))),
		}));
	});
	return { root, meshes, animations: clipOf('animation', tracks) };
}
