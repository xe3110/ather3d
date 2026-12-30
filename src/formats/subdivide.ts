// Subdivision surfaces (Catmull-Clark), as films' models are kept: a cage of few faces, and the smooth shape in it.
// Loaded on demand; imports nothing.
type Numbers = ArrayLike<number>;
/** What something new is a mix of: one of the old after another, each with its share. */
type Mix = number[];
/** How sharp an edge is at its point of the lower number, and at the other. */
type Ends = readonly [number, number];

export interface Cage {
	readonly count: number;
	readonly sizes: Numbers;
	readonly corners: Numbers;
	/** Edges that stay sharp: two points, and for how many divisions; `other`: at the second point, if that differs. */
	readonly creases?: readonly (readonly [a: number, b: number, sharp: number, other?: number])[];
	readonly spikes?: ReadonlyMap<number, number>;
	/** Edges that divide nearer to one end: that one, the other, and the first one's share of 1. */
	readonly leans?: readonly (readonly [to: number, from: number, share: number])[];
}
export interface Smooth {
	readonly sizes: number[];
	readonly corners: number[];
	/** The face of the cage each face is a part of. */
	readonly faces: number[];
	/** A number for each face: those with the same one run smoothly into each other. */
	readonly groups: number[];
	/** Numbers of the cage's points, as the new points have them; or those of its corners. */
	points(data: Numbers, size: number): Float32Array;
	atCorners(data: Numbers, size: number): Float32Array;
	/** The bones each new point follows, from those of the cage's. */
	bones(pairs: readonly (readonly (readonly [joint: number, weight: number])[] | undefined)[]): [number, number][][];
}
const mixed = (mixes: readonly Mix[], data: Numbers, size: number): Float32Array => {
	const out = new Float32Array(mixes.length * size);
	mixes.forEach((mix, i) => { for (let m = 0; m < mix.length; m += 2) for (let k = 0; k < size; k++) out[i * size + k]! += data[mix[m]! * size + k]! * mix[m + 1]!; });
	return out;
};

export function subdivide(cage: Cage, times: number): Smooth {
	// One with many faces is smooth enough sooner.
	while (times > 1 && cage.corners.length * 4 ** times > 2e6) times--;
	let sizes = Array.from(cage.sizes), corners = Array.from(cage.corners), count = cage.count, faces = sizes.map((_, i) => i), sharp = new Map<number, Ends>(), spikes = new Map(cage.spikes), groups: number[] = [], leans = cage.leans ?? [];
	const rounds: { points: Mix[]; corners: Mix[] }[] = [], N = 2 ** 26, key = (a: number, b: number): number => Math.min(a, b) * N + Math.max(a, b);
	for (const [a, b, s, o = s] of cage.creases ?? []) sharp.set(key(a, b), a < b ? [s, o] : [o, s]);
	interface Edge { a: number; b: number; faces: number[]; ends: Ends; sharp: number; id: number }
	const edgesOf = (): Map<number, Edge> => {
		const edges = new Map<number, Edge>();
		for (let f = 0, o = 0; f < sizes.length; o += sizes[f++]!) for (let k = 0; k < sizes[f]!; k++) {
			const a = corners[o + k]!, b = corners[o + ((k + 1) % sizes[f]!)]!, id = key(a, b);
			let e = edges.get(id);
			if (!e) { const ends = sharp.get(id) ?? [0, 0]; edges.set(id, (e = { a, b, faces: [], ends, sharp: (ends[0] + ends[1]) / 2, id: edges.size })); }
			e.faces.push(f);
		}
		// An open edge keeps its line.
		for (const e of edges.values()) if (e.faces.length !== 2) (e.sharp = Infinity), (e.ends = [Infinity, Infinity]);
		return edges;
	};
	for (let round = 0; round < times; round++) {
		const edges = edgesOf(), starts: number[] = [], mids: Mix[] = [], around: { edges: Edge[]; faces: number[] }[] = Array.from({ length: count }, () => ({ edges: [], faces: [] }));
		for (let f = 0, o = 0; f < sizes.length; o += sizes[f++]!) {
			starts.push(o);
			mids.push(corners.slice(o, o + sizes[f]!).flatMap((p) => (around[p]!.faces.push(f), [p, 1 / sizes[f]!])));
		}
		for (const e of edges.values()) around[e.a]!.edges.push(e), around[e.b]!.edges.push(e);
		const blend = (soft: Mix, hard: Mix, s: number): Mix => (s <= 0 ? soft : s >= 1 ? hard : [...soft.map((x, i) => (i & 1 ? x * (1 - s) : x)), ...hard.map((x, i) => (i & 1 ? x * s : x))]);
		const share = (mix: Mix, by: number): Mix => mix.map((x, i) => (i & 1 ? x * by : x));
		const moved = around.map(({ edges: near, faces: by }, p): Mix => {
			const other = (e: Edge): number => (e.a === p ? e.b : e.a), much = (e: Edge): number => e.ends[+(p > other(e))]!, line = ([e, f]: readonly Edge[]): Mix => [p, 0.75, other(e!), 0.125, other(f!), 0.125];
			const n = near.length, own = [p, 1], hard = near.filter((e) => much(e) > 0), always = hard.filter((e) => much(e) === Infinity);
			if (!n) return own;
			const spike = spikes.get(p) ?? 0;
			const soft = (): Mix => [p, (n - 2) / n, ...near.flatMap((e) => [other(e), 1 / (n * n)]), ...by.flatMap((f) => share(mids[f]!, 1 / (n * by.length)))];
			// A corner of an open sheet stays a corner.
			if (always.length > 2 || spike >= 1 || (by.length === 1 && hard.length === 2)) return own;
			if (hard.length > 2) return blend(always.length === 2 ? line(always) : soft(), own, Math.max(...hard.map((e) => (much(e) === Infinity ? 0 : much(e)))));
			if (hard.length === 2) return blend(soft(), line(hard), (much(hard[0]!) + much(hard[1]!)) / 2);
			return blend(soft(), own, spike);
		});
		const line = [...edges.values()].map(({ a, b, faces: by, sharp: s }): Mix => blend([a, 0.25, b, 0.25, ...by.flatMap((f) => share(mids[f]!, 0.25))], [a, 0.5, b, 0.5], s));
		leans = leans.flatMap(([to, from, share]) => {
			const e = edges.get(key(to, from));
			return e ? (line[e.id]!.push(to, 0.75 * (share - 0.5) * (1 - Math.min(1, e.sharp)), from, -0.75 * (share - 0.5) * (1 - Math.min(1, e.sharp))), [[to, count + sizes.length + e.id, share] as const]) : [];
		});
		const next = { sizes: [] as number[], corners: [] as number[], faces: [] as number[] }, at: Mix[] = [], F = count, E = count + sizes.length, creased = new Map<number, Ends>();
		sizes.forEach((n, f) => {
			const o = starts[f]!;
			for (let k = 0; k < n; k++) {
				const here = o + k, on = o + ((k + 1) % n), back = o + ((k + n - 1) % n), p = corners[here]!;
				next.corners.push(p, E + edges.get(key(p, corners[on]!))!.id, F + f, E + edges.get(key(corners[back]!, p))!.id);
				at.push([here, 1], [here, 0.5, on, 0.5], Array.from({ length: n * 2 }, (_, i) => (i & 1 ? 1 / n : o + (i >> 1))), [back, 0.5, here, 0.5]);
				next.sizes.push(4);
				next.faces.push(faces[f]!);
			}
		});
		for (const e of edges.values()) if (e.sharp > 0 && e.faces.length === 2) {
			const [low, high] = e.ends.map((x) => Math.max(0, x - 1)) as [number, number], mid = (low + high) / 2;
			creased.set(key(Math.min(e.a, e.b), E + e.id), [low, mid]), creased.set(key(Math.max(e.a, e.b), E + e.id), [high, mid]);
		}
		rounds.push({ points: [...moved, ...mids, ...line], corners: at });
		(sizes = next.sizes), (corners = next.corners), (faces = next.faces), (sharp = creased), (count = E + edges.size), (spikes = new Map([...spikes].map(([p, s]) => [p, s - 1])));
	}
	// Faces reached without crossing a sharp edge are one smooth piece.
	const near: number[][] = sizes.map(() => []);
	for (const e of edgesOf().values()) if (!(e.sharp > 0)) near[e.faces[0]!]!.push(e.faces[1]!), near[e.faces[1]!]!.push(e.faces[0]!);
	for (let f = 0, id = 0; f < sizes.length; f++) if (!groups[f]) for (const todo = [((groups[f] = ++id), f)]; todo.length; ) for (const g of near[todo.pop()!]!) if (!groups[g]) (groups[g] = id), todo.push(g);
	return {
		sizes, corners, faces, groups,
		points: (data, size) => rounds.reduce<Numbers>((d, r) => mixed(r.points, d, size), data) as Float32Array,
		atCorners: (data, size) => rounds.reduce<Numbers>((d, r) => mixed(r.corners, d, size), data) as Float32Array,
		bones: (pairs) => rounds.reduce((all, r) => r.points.map((mix) => {
			const sum = new Map<number, number>();
			for (let m = 0; m < mix.length; m += 2) for (const [joint, w] of all[mix[m]!] ?? []) sum.set(joint, (sum.get(joint) ?? 0) + w * mix[m + 1]!);
			return [...sum];
		}), pairs as [number, number][][]),
	};
}

interface Layer { readonly data: Numbers; readonly size: number; readonly at?: ((corner: number, point: number, face: number) => number) | undefined }
/** What `makeFaces()` takes of a cage, as it takes the smooth shape. */
export function smoothFaces<F extends { readonly points: Numbers; readonly corners: Numbers; readonly normals?: unknown; readonly uvs?: readonly Layer[]; readonly colors?: Layer | undefined; readonly group?: ((face: number) => number) | undefined; readonly smooth?: unknown }>(smooth: Smooth, cage: F, sizes: Numbers): F {
	const faceOf = Array.from(sizes, (n, f) => new Array<number>(n).fill(f)).flat();
	const spread = <L extends Layer>({ data, size, at, ...rest }: L): L => {
		const own = Float32Array.from({ length: cage.corners.length * size }, (_, i) => { const c = Math.floor(i / size), p = cage.corners[c]!; return data[(at ? at(c, p, faceOf[c]!) : p) * size + (i % size)] ?? 0; });
		return { ...rest, size, data: smooth.atCorners(own, size), at: (corner: number) => corner } as unknown as L;
	};
	const { group, uvs = [], colors } = cage;
	return { ...cage, points: smooth.points(cage.points, 3), corners: smooth.corners, sizes: smooth.sizes, normals: undefined, uvs: uvs.map(spread), colors: colors && spread(colors), group: group && ((face: number) => group(smooth.faces[face]!)), smooth: (face: number) => smooth.groups[face]! };
}
