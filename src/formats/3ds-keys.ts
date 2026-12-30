// The motion in 3DS files: objects on others, instances, cameras that follow a target. Loaded on demand; imports nothing.
import type { AnimationClip, KeyframeTrack } from '../animation/index.ts';
import type { SceneNode } from '../core/index.ts';
import type { ModelMesh } from './load.ts';

type V3 = [number, number, number];
type V4 = [number, number, number, number];
interface Key { readonly at: number; readonly value: number[]; /** From the key before it: a way, or a turn. */ readonly step: number[]; /** Tension, continuity, bias, and ease to and from it. */ readonly how: number[] }
interface Keys { readonly keys: Key[]; readonly loop: boolean }
interface Item { readonly kind: number; readonly name: string; readonly called: string; readonly up: number; readonly pivot: V3; readonly tracks: Map<number, Keys>; /** The meshes it turns into, one for each of the numbers in its track. */ readonly into: string[]; node?: SceneNode }

/** @internal What the reader has so far. */
export interface Still {
	readonly v: DataView;
	readonly root: SceneNode;
	readonly meshes: ModelMesh[];
	/** Where each mesh's own axes are: X, Y, Z and its origin. */
	readonly axes: ReadonlyMap<string, ArrayLike<number>>;
	/** The points of each mesh, and which of them each vertex came from. */
	readonly shapes: ReadonlyMap<string, { readonly points: Float32Array; readonly from: ReadonlyMap<ModelMesh, Uint32Array> }>;
	readonly hidden: ReadonlySet<string>;
	chunks(from: number, end: number, see: (id: number, at: number, end: number) => void): void;
	string(at: number): string;
	node(name: string): SceneNode;
	look(from: V3, to: V3, roll: number): V4;
	/** How far a camera sees up and down, of how far it does to the sides. */
	fov(degrees: number): number;
	linear(c: number): number;
}

const turn = ([ax, ay, az, aw]: ArrayLike<number> & Iterable<number>, [bx, by, bz, bw]: ArrayLike<number> & Iterable<number>): V4 => [aw! * bx! + ax! * bw! + ay! * bz! - az! * by!, aw! * by! - ax! * bz! + ay! * bw! + az! * bx!, aw! * bz! + ax! * by! - ay! * bx! + az! * bw!, aw! * bw! - ax! * bx! - ay! * by! - az! * bz!];
/** The turn around a vector by its length. */
const around = (r: readonly number[]): V4 => { const long = Math.hypot(...r), s = long ? Math.sin(long / 2) / long : 0; return [r[0]! * s, r[1]! * s, r[2]! * s, Math.cos(long / 2)]; };
const mix = (a: readonly number[], x: number, b: readonly number[], y: number): number[] => a.map((v, k) => v * x + b[k]! * y);

/** The way a curve has at key `i`, as far as it would get until the key after it (or since the one before it). */
const slope = (keys: readonly Key[], i: number, after: boolean): number[] => {
	const { at, step, how: [t = 0, c = 0, b = 0] } = keys[i]!, next = keys[i + 1]!, before = at - keys[i - 1]!.at, then = next.at - at, k = ((1 - t) * (after ? then : before)) / (before + then), e = after ? c : -c;
	return mix(step, k * (1 + e) * (1 + b), next.step, k * (1 - e) * (1 - b));
};
const eased = (u: number, from: number, to: number): number => {
	const sum = from + to;
	if (!sum) return u;
	if (sum > 1) (from /= sum), (to /= sum);
	const a = 1 / (2 - from - to);
	return u < from ? (a / from) * u * u : u >= 1 - to ? 1 - (a / to) * (1 - u) ** 2 : (2 * u - from) * a;
};
const valueAt = ({ keys, loop }: Keys, frame: number, turns = false): number[] => {
	const first = keys[0]!, last = keys.at(-1)!;
	if (loop && frame > last.at && last.at > first.at) frame = first.at + ((frame - first.at) % (last.at - first.at));
	const i = Math.max(0, keys.findLastIndex((k) => k.at <= frame)), a = keys[i]!, b = keys[i + 1];
	if (!b || frame <= a.at) return a.value;
	const u = eased((frame - a.at) / (b.at - a.at), a.how[4] ?? 0, b.how[3] ?? 0), d = b.step;
	// At the ends a curve goes as its other end has it.
	const p = i ? slope(keys, i, true) : undefined, q = keys[i + 2] ? slope(keys, i + 1, false) : undefined, from = p ?? (q ? mix(d, 1.5, q, -0.5) : d), to = q ?? mix(d, 1.5, from, -0.5);
	const way = mix(mix(d, u * u * (3 - 2 * u), from, u * (1 - u) ** 2), 1, to, u * u * (u - 1));
	return turns ? turn(around(way), a.value) : mix(a.value, 1, way, 1);
};

/** @internal Places everything as the file's first frame has it, and tells how it goes on. */
export function moveAll({ v, root, meshes, axes, chunks, string, node, look, fov, linear, shapes, hidden }: Still, from: number, until: number): AnimationClip[] {
	const u32 = (at: number): number => v.getUint32(at, true), items = new Map<number, Item>();
	let start = 0, end = 0;
	const keysOf = (at: number, stop: number, size: number, turns: boolean, into?: string[]): Keys => {
		const keys: Key[] = [], count = u32(at + 10);
		for (let o = at + 14, i = 0; i < count && o + 6 <= stop; i++) {
			const frame = u32(o), flags = v.getUint16(o + 4, true), how: number[] = [], f = (): number => ((o += 4), v.getFloat32(o - 4, true));
			o += 6;
			for (let k = 0; k < 5; k++) if (flags & (1 << k)) how[k] = f();
			if (o + size * 4 > stop) break;
			let value = Array.from({ length: size }, f), step = value;
			if (into) { const name = string(o), i = into.indexOf(name); (o += name.length + 1), (value = [i < 0 ? into.push(name) - 1 : i]); }
			const last = keys.at(-1);
			if (turns) {
				// Turns are left-handed here, and go on from the one before.
				const [angle, ...axis] = value as [number, ...number[]], k = -angle / (Math.hypot(...axis) || 1);
				(step = axis.map((x) => x * k)), (value = last ? turn(around(step), last.value) : around(step));
			} else if (last) step = mix(value, 1, last.value, -1);
			if (!last || frame > last.at) keys.push({ at: frame, value, step, how });
		}
		// A name counts as 1 of its own mesh, and none of the others.
		if (into) keys.forEach((k, i) => keys.splice(i, 1, { ...k, value: into.map((_, n) => +(n === k.value[0])) })), keys.forEach((k, i) => i && keys.splice(i, 1, { ...k, step: mix(k.value, 1, keys[i - 1]!.value, -1) }));
		return { keys, loop: v.getUint16(at, true) > 1 };
	};
	chunks(from, until, (kind, at, stop) => {
		if (kind === 0xb008) (start = u32(at)), (end = u32(at + 4));
		if (kind < 0xb002 || kind > 0xb007) return;
		let name = '', called = '', up = 0xffff, id = items.size, pivot: V3 = [0, 0, 0];
		const tracks: Item['tracks'] = new Map(), into: string[] = [];
		chunks(at, stop, (key, o, last) => {
			if (key === 0xb030) id = v.getUint16(o, true);
			else if (key === 0xb010) (name = string(o)), (up = v.getUint16(o + name.length + 5, true));
			else if (key === 0xb011) called = string(o);
			else if (key === 0xb013) pivot = [0, 4, 8].map((k) => v.getFloat32(o + k, true)) as V3;
			else if (key === 0xb026 && u32(o + 10) > 1) tracks.set(key, keysOf(o, last, 0, false, into));
			else if (key >= 0xb020 && key <= 0xb025) { const keys = keysOf(o, last, [3, 4, 3, 1, 1, 3][key - 0xb020]!, key === 0xb021); if (keys.keys.length) tracks.set(key, keys); }
		});
		items.set(id, { kind, name, called, up, pivot, tracks, into });
	});
	const out: KeyframeTrack[] = [], valueOf = (item: Item, key: number, frame: number, or: number[]): number[] => { const keys = item.tracks.get(key); return keys ? valueAt(keys, frame, key === 0xb021) : or; };
	/** What some tracks make, frame by frame while one of them changes; and what it is at the start. */
	const follow = (used: readonly (Keys | undefined)[], at: (frame: number) => ArrayLike<number>, put: (values: ArrayLike<number>) => void, to: Pick<KeyframeTrack, 'target' | 'path'>): void => {
		put(at(start));
		const moving = used.filter((k) => k && k.keys.length > 1), last = Math.min(end, moving.some((k) => k!.loop) ? end : Math.max(...moving.map((k) => k!.keys.at(-1)!.at)));
		if (!moving.length || last <= start) return;
		const frames = Array.from({ length: last - start + 1 }, (_, i) => start + i);
		out.push({ ...to, times: Float32Array.from(frames, (f) => (f - start) / 30), values: Float32Array.from(frames.flatMap((f) => Array.from(at(f)))), interpolation: 'LINEAR' } as KeyframeTrack);
	};
	/** Meshes are where the editor had them: back to their own axes, which the keys move. */
	const ownAxes = (name: string, pivot: V3): { place: (p: ArrayLike<number>, i: number) => number[]; lean: (n: ArrayLike<number>, i: number) => number[] } => {
		const m = axes.get(name) ?? [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], [x, y, z, o] = [0, 3, 6, 9].map((k) => [m[k]!, m[k + 1]!, m[k + 2]!]) as [V3, V3, V3, V3], cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], sides = [cross(y, z), cross(z, x), cross(x, y)] as const, size = sides[0][0] * x[0] + sides[0][1] * x[1] + sides[0][2] * x[2] || 1;
		return {
			// The mirrored ones have their X the other way.
			place: (p, i) => sides.map((s, k) => ((s[0] * (p[i]! - o[0]) + s[1] * (p[i + 1]! - o[1]) + s[2] * (p[i + 2]! - o[2])) / size) * (k || size > 0 ? 1 : -1) - pivot[k]!),
			lean(n, i) { const up = [x, y, z].map((s, k) => (s[0] * n[i]! + s[1] * n[i + 1]! + s[2] * n[i + 2]!) * (k || size > 0 ? 1 : -1)), long = Math.hypot(...up) || 1; return up.map((c) => c / long); },
		};
	};
	const used = new Set<ModelMesh>(), still = [...meshes], shaped = new Map<string, ModelMesh[]>();
	for (const item of items.values()) if (item.kind === 0xb002) {
		const { name, called, pivot, tracks, into } = item, own = (item.node = node(called || name)), { place, lean } = ownAxes(name, pivot), key = `${name} ${pivot} ${into}`;
		let own3 = shaped.get(key);
		if (!own3) shaped.set(key, (own3 = still.filter((mesh) => mesh.node.name === name).map((mesh) => {
			const { positions: p, normals: n } = mesh.geometry, positions = new Float32Array(p.length), normals = new Float32Array(p.length);
			for (let i = 0; i < p.length; i += 3) positions.set(place(p, i), i), normals.set(lean(n, i), i);
			// How far each vertex is from where the other meshes have it.
			const from = shapes.get(name)!.from.get(mesh)!, morphTargets = into.map((to) => {
				const other = shapes.get(to), own = ownAxes(to, pivot), alike = other && [...other.from].find(([, f]) => f.length === from.length && f.every((x, i) => x === from[i])), moved = new Float32Array(p.length), leant = new Float32Array(p.length);
				if (to !== name && other?.points.length === shapes.get(name)!.points.length) from.forEach((point, i) => {
					own.place(other.points, point * 3).forEach((x, k) => (moved[i * 3 + k] = x - positions[i * 3 + k]!));
					if (alike) own.lean(alike[0].geometry.normals!, i * 3).forEach((x, k) => (leant[i * 3 + k] = x - normals[i * 3 + k]!));
				});
				return { name: to, positions: moved, normals: leant };
			});
			return { ...mesh, geometry: { ...mesh.geometry, positions, normals, ...(into.length ? { morphTargets } : {}) }, ...(into.length ? { morphWeights: new Float32Array(into.length) } : {}) };
		})));
		for (const mesh of own3) {
			const shown = used.has(mesh) ? { ...mesh, node: node(name), ...(into.length ? { morphWeights: new Float32Array(into.length) } : {}) } : mesh, i = still.findIndex((s) => s.node === shown.node);
			if (i < 0) meshes.push(shown);
			else meshes[i] = shown;
			used.add(mesh), own.add(shown.node);
			if (into.length) follow([tracks.get(0xb026)], (f) => valueOf(item, 0xb026, f, []), (w) => shown.morphWeights!.set(w), { target: shown.node, path: 'weights' });
		}
		follow([tracks.get(0xb020)], (f) => valueOf(item, 0xb020, f, [0, 0, 0]), (p) => own.setPosition(p[0]!, p[1]!, p[2]!), { target: own, path: 'translation' });
		follow([tracks.get(0xb021)], (f) => valueOf(item, 0xb021, f, [0, 0, 0, 1]), (q) => own.setQuaternion(q[0]!, q[1]!, q[2]!, q[3]!), { target: own, path: 'rotation' });
		follow([tracks.get(0xb022)], (f) => valueOf(item, 0xb022, f, [1, 1, 1]), (s) => own.setScale(s[0]!, s[1]!, s[2]!), { target: own, path: 'scale' });
	}
	const all = [...items.values()];
	// Those that are only there to be turned into aren't shown.
	for (const name of new Set(all.flatMap((i) => i.into))) if (hidden.has(name)) for (let i = meshes.length; i--; ) if (meshes[i]!.node.name === name) meshes[i]!.node.parent?.remove(meshes[i]!.node), meshes.splice(i, 1);
	// Cameras and lights stay at the top, as what they aim at may be on something else; what is on them goes along.
	for (const item of all) if (item.kind !== 0xb002) { const what = ({ 0xb003: 'camera', 0xb005: 'point-light', 0xb007: 'spot-light' } as Readonly<Record<number, string>>)[item.kind], own = what && root.children.find((n) => n.name === item.name && n.attachment?.kind === what); if (own) item.node = own; }
	for (const { kind, node: own, up } of all) if (own && kind === 0xb002) (items.get(up)?.node ?? root).add(own);
	/** Those an item is on, itself first. */
	const over = (item: Item): Item[] => { const list: Item[] = []; for (let i: Item | undefined = item; i && !list.includes(i); i = items.get(i.up)) list.push(i); return list; };
	const placeOf = (item: Item, frame: number): V3 => over(item).reduce<number[]>((p, on, i) => {
		const at = valueOf(on, 0xb020, frame, [0, 0, 0]);
		if (!i) return at;
		const q = valueOf(on, 0xb021, frame, [0, 0, 0, 1]), size = valueOf(on, 0xb022, frame, [1, 1, 1]);
		return mix(turn(turn(q, [...p.map((x, k) => x * size[k]!), 0]), [-q[0]!, -q[1]!, -q[2]!, q[3]!]).slice(0, 3), 1, at, 1);
	}, []) as V3;
	for (const item of all) {
		const { kind, name, tracks, node: own } = item, camera = kind === 0xb003, aim = all.find((i) => i.kind === (camera ? 0xb004 : 0xb006) && i.name === name);
		if (kind === 0xb002) continue;
		if (!own || !tracks.has(0xb020)) continue;
		const held = own.attachment as unknown as Record<string, unknown>, moves = (i: Item): (Keys | undefined)[] => over(i).flatMap((o) => [...o.tracks].flatMap(([key, keys]) => (key < 0xb023 ? [keys] : [])));
		follow(moves(item), (f) => placeOf(item, f), (p) => own.setPosition(p[0]!, p[1]!, p[2]!), { target: own, path: 'translation' });
		if (aim && kind !== 0xb005) {
			if (!camera) held['direction'] = [0, 0, -1];
			const roll = tracks.get(0xb024);
			follow([...moves(item), ...moves(aim), roll], (f) => look(placeOf(item, f), placeOf(aim, f), roll ? valueAt(roll, f)[0]! : 0), (q) => own.setQuaternion(q[0]!, q[1]!, q[2]!, q[3]!), { target: own, path: 'rotation' });
		}
		const property = camera ? 'fovRad' : 'color', keys = tracks.get(camera ? 0xb023 : 0xb025), stride = camera ? 1 : 3;
		// What a node holds may be another by the time it plays.
		const put = (values: ArrayLike<number>): void => void ((own.attachment as unknown as Record<string, unknown>)[property] = camera ? values[0] : Array.from(values).slice(0, 3));
		if (keys) follow([keys], (f) => valueAt(keys, f).map(camera ? fov : linear), put, { target: { owner: own, property, stride, read: (to: Float32Array) => { const now = (own.attachment as unknown as Record<string, number | number[]>)[property]!; to.set(typeof now === 'number' ? [now] : now); }, write: put }, path: 'property' });
	}
	return out.length ? [{ name: 'motion', tracks: out, duration: (end - start) / 30 }] : [];
}
