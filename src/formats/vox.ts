// VOX: MagicaVoxel's models, as the outsides of their cubes.
import { SceneNode, type GeometryData } from '../core/index.ts';
import { createMat4 } from '../math/index.ts';
import { linear, makeFaces } from './faces.ts';
import type { Model, ModelMesh } from './load.ts';
import { place } from './pose.ts';

type Dict = Record<string, string>;
const PLAIN = { name: 'voxels', data: { roughness: 0.8 } };

/** VOX models, for `loadModel()`. Faces that touch another cube are left out, and those of one color in a row are one. */
export const vox = (file: Uint8Array): Model => {
	const v = new DataView(file.buffer, file.byteOffset, file.byteLength), text = new TextDecoder();
	if (v.byteLength < 20 || v.getUint32(0) !== 0x564f5820) throw new Error('ather3d: not a VOX file');
	const models: { size: number[]; cubes: Uint8Array }[] = [], nodes = new Map<number, { kind: string; attrs: Dict; frame: Dict; kids: number[] }>(), layers = new Map<number, Dict>();
	let palette: Uint8Array | undefined;
	for (let at = 20; at + 12 <= v.byteLength; ) {
		const kind = text.decode(file.subarray(at, at + 4)), size = v.getInt32(at + 4, true), start = at + 12;
		let o = start;
		const int = (): number => v.getInt32((o += 4) - 4, true), string = (): string => { const n = int(); return text.decode(file.subarray(o, (o += n))); };
		const dict = (): Dict => Object.fromEntries(Array.from({ length: int() }, () => [string(), string()]));
		if (kind === 'SIZE') models.push({ size: [int(), int(), int()], cubes: new Uint8Array() });
		else if (kind === 'XYZI') models.at(-1)!.cubes = file.subarray(start + 4, start + 4 + int() * 4);
		else if (kind === 'RGBA') palette = file.subarray(start, start + 1024);
		else if (kind === 'LAYR') layers.set(int(), dict());
		else if (kind === 'nTRN' || kind === 'nGRP' || kind === 'nSHP') {
			const id = int(), attrs = dict(), node = { kind, attrs, frame: {} as Dict, kids: [] as number[] };
			if (kind === 'nTRN') {
				node.kids.push(int());
				int();
				node.attrs['layer'] = `${int()}`;
				if (int()) node.frame = dict();
			} else for (let n = int(); n-- > 0; ) {
				node.kids.push(int());
				if (kind === 'nSHP') dict();
			}
			nodes.set(id, node);
		}
		at = start + size;
	}
	const colorOf = (i: number): number[] => palette ? [0, 1, 2].map((k) => linear(palette[(i - 1) * 4 + k]! / 255)) : builtIn(i);
	const shapes = models.map(({ size, cubes }) => geometryOf(size, cubes, colorOf)), root = new SceneNode(), meshes: ModelMesh[] = [];
	const show = (model: number, parent: SceneNode): void => {
		const geometry = shapes[model];
		if (!geometry) return;
		const node = new SceneNode();
		parent.add(node);
		meshes.push({ node, geometry, material: PLAIN });
	};
	const visit = (id: number, parent: SceneNode): void => {
		const n = nodes.get(id);
		if (!n || n.attrs['_hidden'] === '1' || layers.get(+n.attrs['layer']!)?.['_hidden'] === '1') return;
		if (n.kind === 'nSHP') return n.kids.forEach((k) => show(k, parent));
		let to = parent;
		if (n.kind === 'nTRN') {
			// A byte tells the turn: which column each row's one is in, and its sign.
			const r = +(n.frame['_r'] ?? 4), m = createMat4().fill(0), a = r & 3, b = (r >> 2) & 3;
			[a, b, 3 - a - b].forEach((column, row) => (m[column * 4 + row] = r & (16 << row) ? -1 : 1));
			m.set((n.frame['_t'] ?? '0 0 0').split(' ').map(Number), 12);
			m[15] = 1;
			parent.add((to = place(new SceneNode({ name: n.attrs['_name'] ?? '' }), m)));
		}
		n.kids.forEach((k) => visit(k, to));
	};
	if (nodes.size) visit(0, root);
	else shapes.forEach((_, i) => show(i, root));
	return { root, meshes, up: 'z' };
};

/** The palette for files without their own: a cube of 6 shades a channel, then ramps of red, green, blue and gray. */
const builtIn = (i: number): number[] => {
	const n = i - 1, ramp = [238, 221, 187, 170, 136, 119, 85, 68, 34, 17], c = (n - 215) % 10, k = Math.floor((n - 215) / 10);
	return (n < 215 ? [Math.floor(n / 36), Math.floor(n / 6) % 6, n % 6].map((s) => 255 - s * 51) : [0, 1, 2].map((s) => (k === 3 || k === s ? ramp[c]! : 0))).map((s) => linear(s / 255));
};

const geometryOf = ([w, d, h]: number[], cubes: Uint8Array, colorOf: (i: number) => number[]): GeometryData | undefined => {
	const size = [w!, d!, h!], grid = new Uint8Array(w! * d! * h!), points: number[] = [], corners: number[] = [], colors: number[] = [], normals: number[] = [], steps = [1, w!, w! * d!];
	for (let i = 0; i < cubes.length; i += 4) grid[cubes[i]! + cubes[i + 1]! * w! + cubes[i + 2]! * steps[2]!] = cubes[i + 3]!;
	for (let axis = 0; axis < 3; axis++) for (const side of [-1, 1]) {
		const u = (axis + 1) % 3, t = (axis + 2) % 3, U = size[u]!, T = size[t]!, mask = new Uint8Array(U * T);
		for (let z = 0; z < size[axis]!; z++) {
			for (let y = 0; y < T; y++) for (let x = 0; x < U; x++) {
				const at = z * steps[axis]! + x * steps[u]! + y * steps[t]!, next = z + side;
				mask[y * U + x] = grid[at]! && !(next >= 0 && next < size[axis]! && grid[at + side * steps[axis]!]) ? grid[at]! : 0;
			}
			for (let y = 0; y < T; y++) for (let x = 0; x < U; x++) {
				const c = mask[y * U + x]!;
				if (!c) continue;
				// As wide as the color goes on, then as high as rows like it do.
				let a = 1, b = 1;
				while (x + a < U && mask[y * U + x + a] === c) a++;
				grow: for (; y + b < T; b++) for (let k = 0; k < a; k++) if (mask[(y + b) * U + x + k] !== c) break grow;
				for (let k = 0; k < b; k++) mask.fill(0, (y + k) * U + x, (y + k) * U + x + a);
				const first = points.length / 3;
				for (const [i, j] of [[0, 0], [a, 0], [a, b], [0, b]] as const) {
					const p = [0, 0, 0];
					p[axis] = z + (side > 0 ? 1 : 0), (p[u] = x + i), (p[t] = y + j);
					// Models turn around their middle, rounded down.
					points.push(...p.map((q, k) => q - Math.floor(size[k]! / 2)));
				}
				corners.push(...(side > 0 ? [0, 1, 2, 3] : [0, 3, 2, 1]).map((k) => first + k));
				colors.push(...colorOf(c));
				normals.push(...[0, 1, 2].map((k) => (k === axis ? side : 0)));
			}
		}
	}
	const at = (_: number, __: number, face: number): number => face;
	return corners.length ? makeFaces({ points, corners, sizes: new Uint8Array(corners.length / 4).fill(4), normals: { data: normals, size: 3, at }, colors: { data: colors, size: 3, at } })[0]!.geometry : undefined;
};
