// What moves in a USDZ file: skeletons, blend shapes, and an animation. Loaded when there is one of them to write.
import type { AnimationClip, NodeKeyframeTrack } from '../animation/index.ts';
import type { GeometryData, MeshAttachment, SceneNode } from '../core/index.ts';

/** Time codes in a second. */
const RATE = 60;
const slerp = (a: readonly number[], b: readonly number[], u: number): number[] => {
	const dot = a.reduce((s, x, i) => s + x * b[i]!, 0), angle = Math.acos(Math.min(1, Math.abs(dot))), s = Math.sin(angle), [p, q] = s > 1e-6 ? [Math.sin((1 - u) * angle) / s, Math.sin(u * angle) / s] : [1 - u, u];
	return a.map((x, i) => x * p + b[i]! * q * Math.sign(dot || 1));
};
/** What a track has at a time. */
const at = ({ path, times, values, interpolation }: NodeKeyframeTrack, t: number): number[] => {
	const cubic = interpolation === 'CUBICSPLINE', n = values.length / times.length, size = cubic ? n / 3 : n, get = (key: number, part = 0): number[] => Array.from(values.subarray(key * n + part * size, key * n + part * size + size));
	let i = times.length - 1;
	while (i > 0 && times[i]! > t + 1e-6) i--;
	const from = times[i]!, span = times[i + 1]! - from, u = (t - from) / span, a = get(i, +cubic);
	if (!(u > 0) || interpolation === 'STEP') return a;
	const b = get(i + 1, +cubic);
	if (!cubic) return path === 'rotation' ? slerp(a, b, u) : a.map((x, k) => x + (b[k]! - x) * u);
	const out = get(i, 2), into = get(i + 1), v = a.map((x, k) => (2 * u ** 3 - 3 * u * u + 1) * x + (u ** 3 - 2 * u * u + u) * span * out[k]! + (3 * u * u - 2 * u ** 3) * b[k]! + (u ** 3 - u * u) * span * into[k]!), long = path === 'rotation' ? Math.hypot(...v) : 1;
	return v.map((x) => x / long);
};
/** The times at which straight lines between them follow tracks well. */
const timesOf = (tracks: readonly NodeKeyframeTrack[]): number[] => {
	const all = new Set<number>(), add = (t: number): unknown => all.add(Math.round(t * RATE * 100) / 100);
	for (const { times, interpolation } of tracks) times.forEach((t, i) => {
		add(t);
		const last = times[i - 1];
		if (last === undefined) return;
		if (interpolation === 'STEP') add(Math.max(last, t - 0.01 / RATE));
		else if (interpolation === 'CUBICSPLINE') for (let s = last + 1 / 30; s < t - 0.005; s += 1 / 30) add(s);
	});
	return [...all].sort((a, b) => a - b);
};
const PATHS = { translation: 'position', rotation: 'quaternion', scale: 'scale' } as const;

interface Text {
	readonly tuple: (v: ArrayLike<number>) => string;
	readonly tuples: (a: ArrayLike<number>, n: number) => string;
	/** A name nothing beside it has. */
	readonly names: (used: Set<string>, name: string) => string;
}
/** @internal A mesh with a skin or blend shapes. */
export interface Rigged { readonly node: SceneNode; readonly mesh: MeshAttachment; readonly head: string; readonly body: string }

/** @internal */
export const rigger = (root: SceneNode, clip: AnimationClip | undefined, { tuple, tuples, names }: Text, warn: (message: string) => void) => {
	const tracks = new Map<SceneNode, NodeKeyframeTrack[]>();
	for (const track of clip?.tracks ?? []) {
		if (track.path === 'property' || typeof track.interpolation === 'object') warn('tracks of properties, and those with curves of their own, are left out of USDZ files');
		else if (track.times.length) tracks.set(track.target, [...(tracks.get(track.target) ?? []), track]);
	}
	const quat = ([x, y, z, w]: readonly number[]): string => tuple([w!, x!, y!, z!]), list = (a: readonly string[]): string => `[${a.join(', ')}]`;
	/** A property that may change: its line, or a line for each time. */
	const prop = (name: string, own: readonly NodeKeyframeTrack[], value: (time?: number) => string): string => {
		const times = timesOf(own);
		return times.length ? `${name}.timeSamples = {\n${times.map((t) => `${t}: ${value(t / RATE)},`).join('\n')}\n}\n` : `${name} = ${value()}\n`;
	};
	const trackOf = (node: SceneNode, path: NodeKeyframeTrack['path']): NodeKeyframeTrack[] => (tracks.get(node) ?? []).filter((t) => t.path === path).slice(0, 1);
	const now = (node: SceneNode, path: keyof typeof PATHS, time?: number): number[] => { const [track] = trackOf(node, path); return track && time !== undefined ? at(track, time) : Array.from(node[PATHS[path]] as ArrayLike<number>); };
	return {
		head: clip ? `startTimeCode = 0\nendTimeCode = ${Math.round(clip.duration * RATE * 100) / 100}\ntimeCodesPerSecond = ${RATE}\nframesPerSecond = ${RATE}\n` : '',
		/** Where a node is, when the clip moves it. */
		place: (node: SceneNode): string | undefined => tracks.get(node)?.some((t) => t.path !== 'weights') ? `${prop('double3 xformOp:translate', trackOf(node, 'translation'), (t) => tuple(now(node, 'translation', t)))}${prop('quatf xformOp:orient', trackOf(node, 'rotation'), (t) => quat(now(node, 'rotation', t)))}${prop('float3 xformOp:scale', trackOf(node, 'scale'), (t) => tuple(now(node, 'scale', t)))}uniform token[] xformOpOrder = ["xformOp:translate", "xformOp:orient", "xformOp:scale"]\n` : undefined,
		/** Skeletons with the meshes that follow them, for inside `root`. */
		rigs(all: readonly Rigged[], used: Set<string>, path: string): string {
			// Meshes with one skin share its skeleton. One with blend shapes alone follows a joint of its own: its node.
			const groups = new Map<unknown, Rigged[]>();
			for (const r of all) { const key = r.mesh.skin ?? r.node; groups.set(key, [...(groups.get(key) ?? []), r]); }
			return [...groups.values()].map((group) => {
				const { node, mesh: { skin } } = group[0]!, joints = skin?.joints ?? [node], own = names(used, 'Rig'), base = `${path}/${own}`, bones: { node: SceneNode; path: string }[] = [], place = new Map<SceneNode, number>(), inside = new Map<SceneNode | null, Set<string>>();
				if (skin?.bindMatrix) warn('a skin that is bound apart from its mesh is written as one that is not');
				// Each joint with all it hangs from, up to the root: what holds a joint comes before it.
				const bone = (n: SceneNode): number => {
					let i = place.get(n);
					if (i !== undefined) return i;
					const up = n.parent && n.parent !== root && n !== root ? bone(n.parent) : -1, under = up < 0 ? null : n.parent;
					if (!inside.has(under)) inside.set(under, new Set());
					place.set(n, (i = bones.length));
					bones.push({ node: n, path: (up < 0 ? '' : `${bones[up]!.path}/`) + names(inside.get(under)!, n.name || 'joint') });
					return i;
				};
				const index = joints.map(bone), identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], bind: ArrayLike<number>[] = bones.map(() => identity);
				if (bones.some(({ node: n }) => !n.parent && n !== root)) warn('a mesh follows joints that are not under the node being exported: it may be out of place');
				index.forEach((to, i) => { const m = skin?.inverseBindMatrices; if (m) bind[to] = inverse(m.subarray(i * 16, i * 16 + 16)); });
				const rows = (m: ArrayLike<number>): string => `(${[0, 4, 8, 12].map((c) => tuple([m[c]!, m[c + 1]!, m[c + 2]!, m[c + 3]!])).join(', ')})`, bent = (how: keyof typeof PATHS): NodeKeyframeTrack[] => bones.flatMap((b) => trackOf(b.node, how)), named = `uniform token[] joints = ${list(bones.map((b) => `"${b.path}"`))}\n`;
				const sizes: number[][][] = [], moves: number[][] = [], out = inverse(root.worldMatrix), moved = (joint: number): number[] => (moves[joint] ??= times(times(out, joints[joint]?.worldMatrix ?? root.worldMatrix), skin?.inverseBindMatrices?.subarray(joint * 16, joint * 16 + 16) ?? identity));
				const shapes: { name: string; of: Rigged; k: number }[] = [], shapeNames = new Set<string>(), meshNames = new Set(['Skeleton', 'Motion']);
				const meshes = group.map((r) => {
					const g: GeometryData = r.mesh.geometry.value, count = g.positions.length / 3, targets = r.mesh.morphWeights?.length ? g.morphTargets ?? [] : [], wide = skin && g.joints && g.weights ? g.joints.length / count : 0, weights = wide ? evened(g.weights!, wide) : [1], meshName = names(meshNames, 'Mesh'), mine = targets.map((target, k) => { const name = names(shapeNames, target.name || `shape${k}`); shapes.push({ name, of: r, k }); return { name, target }; });
					// How far it reaches as it stands: viewers don't draw what they take to be out of sight.
					const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
					for (let i = 0; i < count; i++) {
						const p = [0, 1, 2].map((k) => g.positions[i * 3 + k]! + targets.reduce((sum, t, n) => sum + (t.positions?.[i * 3 + k] ?? 0) * r.mesh.morphWeights![n]!, 0)), to = [0, 0, 0];
						for (let j = 0; j < (wide || 1); j++) { const w = weights[wide ? i * wide + j : 0]!, m = w ? moved(wide ? g.joints![i * wide + j]! : 0) : identity; if (w) for (let k = 0; k < 3; k++) to[k]! += w * spot(m, p, k); }
						to.forEach((x, k) => ((low[k] = Math.min(low[k]!, x)), (high[k] = Math.max(high[k]!, x))));
					}
					sizes.push([low, high]);
					const pinned = wide ? '"vertex"' : '"constant"', info = `(\nelementSize = ${wide || 1}\ninterpolation = ${pinned}\n)\n`;
					return `def Mesh "${meshName}" ${r.head.replace('"MaterialBindingAPI"', '"MaterialBindingAPI", "SkelBindingAPI"')}{\nfloat3[] extent = [${tuple(low)}, ${tuple(high)}]\n${r.body}rel skel:skeleton = <${base}/Skeleton>\nmatrix4d primvars:skel:geomBindTransform = ${rows(identity)}\nint[] primvars:skel:jointIndices = [${wide ? Array.from(g.joints!, (j, i) => (weights[i] ? index[j] ?? 0 : 0)).join(', ') : index[0]}] ${info}float[] primvars:skel:jointWeights = [${weights.join(', ')}] ${info}${
						mine.length ? `uniform token[] skel:blendShapes = ${list(mine.map((m) => `"${m.name}"`))}\nrel skel:blendShapeTargets = ${list(mine.map((m) => `<${base}/${meshName}/${m.name}>`))}\n` : ''
					}${mine.map(({ name, target: t }) => `def BlendShape "${name}"\n{\nuniform vector3f[] offsets = [${tuples(t.positions ?? new Float32Array(count * 3), 3)}]\n${t.normals ? `uniform vector3f[] normalOffsets = [${tuples(t.normals, 3)}]\n` : ''}}\n`).join('')}}\n`;
				}).join('');
				const weighed = group.flatMap((r) => trackOf(r.node, 'weights'));
				return `def SkelRoot "${own}"\n{\nfloat3[] extent = [${[Math.min, Math.max].map((most, i) => tuple([0, 1, 2].map((k) => most(...sizes.map((s) => s[i]![k]!))))).join(', ')}]\ndef Skeleton "Skeleton" (\nprepend apiSchemas = ["SkelBindingAPI"]\n)\n{\n${named}uniform matrix4d[] bindTransforms = ${list(bind.map(rows))}\nuniform matrix4d[] restTransforms = ${list(bones.map((b) => rows(b.node === root ? identity : b.node.localMatrix)))}\nrel skel:animationSource = <${base}/Motion>\n}\ndef SkelAnimation "Motion"\n{\n${named}${
					prop('float3[] translations', bent('translation'), (t) => list(bones.map((b) => tuple(b.node === root ? [0, 0, 0] : now(b.node, 'translation', t)))))
				}${prop('quatf[] rotations', bent('rotation'), (t) => list(bones.map((b) => quat(b.node === root ? [0, 0, 0, 1] : now(b.node, 'rotation', t)))))}${prop('half3[] scales', bent('scale'), (t) => list(bones.map((b) => tuple(b.node === root ? [1, 1, 1] : now(b.node, 'scale', t)))))}${
					shapes.length ? `uniform token[] blendShapes = ${list(shapes.map((s) => `"${s.name}"`))}\n${prop('float[] blendShapeWeights', weighed, (t) => list(shapes.map(({ of, k }) => { const [track] = trackOf(of.node, 'weights'); return `${+((track && t !== undefined ? at(track, t)[k] : of.mesh.morphWeights![k]) ?? 0).toPrecision(6)}`; })))}` : ''
				}}\n${meshes}}\n`;
			}).join('');
		},
	};
};
/** Weights that add up to 1 for each vertex: USD takes them as they are. */
const evened = (weights: Float32Array, wide: number): number[] => Array.from(weights, (w, i) => { let sum = 0; for (let k = 0, from = i - (i % wide); k < wide; k++) sum += weights[from + k]!; return +(w / (sum || 1)).toPrecision(6); });
const spot = (m: ArrayLike<number>, p: readonly number[], k: number): number => m[k]! * p[0]! + m[4 + k]! * p[1]! + m[8 + k]! * p[2]! + m[12 + k]!;
const times = (a: ArrayLike<number>, b: ArrayLike<number>): number[] => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + (i % 4)]! * b[(i >> 2) * 4 + k]!, 0));
/** Of a matrix that moves, turns, scales and shears. */
const inverse = (m: ArrayLike<number>): number[] => {
	const [a, b, c] = [0, 4, 8].map((k) => [m[k]!, m[k + 1]!, m[k + 2]!]) as [number[], number[], number[]], cross = (p: number[], q: number[]): number[] => [0, 1, 2].map((k) => p[(k + 1) % 3]! * q[(k + 2) % 3]! - p[(k + 2) % 3]! * q[(k + 1) % 3]!), r = [cross(b, c), cross(c, a), cross(a, b)], det = a.reduce((s, x, k) => s + x * r[0]![k]!, 0) || 1, t = [m[12]!, m[13]!, m[14]!];
	return [...[0, 1, 2].flatMap((k) => [...r.map((v) => v[k]! / det), 0]), ...r.map((v) => -v.reduce((s, x, k) => s + x * t[k]!, 0) / det), 1];
};
