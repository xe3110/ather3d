// USD's own shapes, as points and faces. Loaded on demand; imports nothing at run time.
const SIDES = 32;
type Shape = { points: number[]; sizes: number[]; corners: number[]; normals: number[] };

/** The corners of a cube, sphere, cylinder, cone or capsule, each face with its normals. */
export function shapeOf(type: string, size: (name: string, or: number) => number, axis = 'Z'): Shape | undefined {
	const out: Shape = { points: [], sizes: [], corners: [], normals: [] };
	const face = (points: readonly (readonly number[])[], normals: readonly (readonly number[])[]): void => {
		points.forEach((p, i) => {
			out.corners.push(out.points.length / 3);
			// Round shapes stand along Z here, and turn to the axis they say.
			for (const [to, v] of [[out.points, p], [out.normals, normals[i]!]] as const) to.push(...(axis === 'X' ? [v[2]!, v[0]!, v[1]!] : axis === 'Y' ? [v[1]!, v[2]!, v[0]!] : v));
		});
		out.sizes.push(points.length);
	};
	if (type === 'Cube') {
		const h = size('size', 2) / 2;
		for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
			const at = (u: number, w: number): number[] => { const p = [0, 0, 0]; p[a] = s * h; p[(a + 1) % 3] = u * h * s; p[(a + 2) % 3] = w * h; return p; }, n = [0, 0, 0];
			n[a] = s;
			face([at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)], [n, n, n, n]);
		}
		return out;
	}
	const r = size('radius', type === 'Capsule' ? 0.5 : 1), h = size('height', type === 'Capsule' ? 1 : 2) / 2, tilt = Math.atan2(r, h * 2);
	/** Outlines from the bottom up: how far out, how high, and which way out is, from the side. */
	const arc = (from: number, to: number, z: number): number[][] => Array.from({ length: 9 }, (_, i) => { const a = ((from + ((to - from) * i) / 8) * Math.PI) / 180; return [r * Math.cos(a), z + r * Math.sin(a), a]; });
	const down = -Math.PI / 2;
	const lines = type === 'Sphere' ? [[...arc(-90, 0, 0), ...arc(0, 90, 0).slice(1)]]
		: type === 'Capsule' ? [[...arc(-90, 0, -h), ...arc(0, 90, h)]]
		: type === 'Cylinder' ? [[[0, -h, down], [r, -h, down]], [[r, -h, 0], [r, h, 0]], [[r, h, -down], [0, h, -down]]]
		: type === 'Cone' ? [[[0, -h, down], [r, -h, down]], [[r, -h, tilt], [0, h, tilt]]] : undefined;
	if (!lines) return undefined;
	const spin = (i: number, [x, z]: readonly number[]): number[] => [x! * Math.cos((i / SIDES) * Math.PI * 2), x! * Math.sin((i / SIDES) * Math.PI * 2), z!];
	for (const line of lines) for (let k = 1; k < line.length; k++) for (let i = 0; i < SIDES; i++) {
		const [a, b] = [line[k - 1]!, line[k]!], turns = [[i, a], [i + 1, a], [i + 1, b], [i, b]] as const, keep = turns.filter(([, p], j) => p[0]! > 1e-9 * r || j === 0 || j === 2);
		face(keep.map(([j, p]) => spin(j, p)), keep.map(([j, p]) => spin(j, [Math.cos(p[2]!), Math.sin(p[2]!)])));
	}
	return out;
}
