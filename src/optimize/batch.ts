import { SceneNode, type GeometryData, type MaterialData, type MeshAttachment, type ResourceHandle, type SceneGraph } from '../core/index.ts';
import { viewExtent } from '../controls/pointer-ray.ts';
import { createMat4, invertMat4, type AABB, type Mat4 } from '../math/index.ts';
import { registerMaterial, uploadGeometry, uploadedGeometry, type Renderer } from '../renderer/index.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface BatchOptions {
	/** Which meshes may be batched (default: all that can be). */
	readonly filter?: (node: SceneNode) => boolean;
	/** Meshes that share geometry, and a material but for its color, are drawn as instances from this many on (default 16); fewer are merged while they stand still. */
	readonly instanceFrom?: number;
	/** Meshes of more vertices than this are not merged: one draw call is little next to them (default 5,000). */
	readonly mergeBelow?: number;
	/** Vertices merged in all, which is what bounds the memory: about 60 bytes each (default 2,000,000). */
	readonly maxVertices?: number;
}

export interface MeshBatch extends Disposable {
	/** How many meshes the batch draws, and in how many draw calls at most. More when merged meshes start to move. */
	readonly meshes: number;
	readonly draws: number;
	/**
	 * Follows what moved, was hidden, shown, removed or recolored since the last call. Call it before each render. With the
	 * render's `camera` and `aspect`, only the meshes in its view are drawn, and shadows still show the others: call it
	 * again before drawing from another camera (a mirror's, a probe's), or without one to draw them all.
	 */
	update(camera?: SceneNode, aspect?: number): void;
	/** Gives the meshes back to the renderer, as they were. */
	dispose(): void;
}

interface Item {
	readonly node: SceneNode;
	readonly mesh: MeshAttachment;
	readonly material: MaterialData;
	/** What draws it as an instance. */
	readonly set: InstanceSet;
	epoch: number;
	/** Its bounding sphere in the world. */
	x: number;
	y: number;
	z: number;
	r: number;
	/** 2: in view, 1: out of it, 0: hidden. */
	state: number;
	/** Where its matrix is in the instances (-1: not drawn), and where it was before that changed. */
	at: number;
	was: number;
	/** The color it was last drawn with. */
	readonly color: number[];
	/** Its part of the merged indices. */
	from: number;
	to: number;
}
interface InstanceSet {
	/** The middle of its geometry's bounds, and half their size. */
	readonly box: readonly number[];
	/** Those it draws now. */
	items: Item[];
	/** All that it may come to draw. */
	count: number;
	/** Whether they differ in color. */
	tinted: boolean;
	readonly mirrored: boolean;
	write?(order: boolean, changed: readonly Item[], tints: boolean): void;
	/** Tells motion vectors that nothing has moved. */
	rest?(): void;
}

/** The optional vertex attributes: floats a vertex, and what stands in for them where a mesh has none. */
const ATTRIBUTES = [['uvs', 2, 0], ['uvs1', 2, 0], ['uvs2', 2, 0], ['uvs3', 2, 0], ['colors', 4, 1], ['moreUVs', 16, 0], ['allUVs', 32, 0]] as const;
const determinant = (m: Mat4): number =>
	m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!);

/**
 * Draws the meshes under `root` in few draw calls. Those that share geometry are drawn as instances, each in its own
 * color; the rest, of any shapes, are merged while they stand still, and become instances once they move. The nodes stay
 * as they are, to move, hide and pick (a `Raycaster` hits them, not the batch); `update()` before each render follows.
 *
 * Meshes that are skinned, morphed, instanced, see-through, lines, points or sprites, or have custom shaders, go on
 * drawing on their own. Changing a mesh's geometry or material (but for its color), or adding meshes, takes a new batch.
 */
export function batchMeshes(scene: SceneGraph, renderer: Renderer, root: SceneNode = scene.root, options: BatchOptions = {}): MeshBatch {
	const { filter, instanceFrom = 16, mergeBelow = 5000, maxVertices = 2e6 } = options;
	const { backend } = renderer;
	const ids = new Map<unknown, number>();
	const idOf = (v: unknown): number => ids.get(v) ?? (ids.set(v, ids.size), ids.size - 1);
	/** Equal for materials that differ in nothing but color. */
	const looks = new Map<MaterialData, string>();
	const lookOf = (mat: MaterialData): string => {
		let look = looks.get(mat);
		if (look === undefined) {
			const plain = (v: unknown): unknown => (v && typeof v === 'object' ? ('value' in v ? idOf(v.value) : Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype ? Object.entries(v).map(([k, x]) => [k, plain(x)]) : idOf(v)) : typeof v === 'function' ? idOf(v) : v);
			look = JSON.stringify(Object.keys(mat).sort().map((k) => [k, k === 'baseColor' ? mat.baseColor[3] : plain(mat[k as keyof MaterialData])]));
			looks.set(mat, look);
		}
		return look;
	};
	/** Whether `n` is in the scene, with all it is in visible. Meshes mostly come many to a parent, so its last answer is kept. */
	let parent: SceneNode | null = null, inSight = false;
	const inScene = (n: SceneNode | null): boolean => {
		if (n === parent) return inSight;
		parent = n;
		while (n?.visible && n.parent) n = n.parent;
		return (inSight = n === scene.root && n.visible);
	};
	const place = (item: Item): void => {
		const o = item.set.box, m = item.node.worldMatrix, x = o[0]!, y = o[1]!, z = o[2]!, a = o[3]!, b = o[4]!, c = o[5]!;
		const ax = m[0]! * a, ay = m[1]! * a, az = m[2]! * a, bx = m[4]! * b, by = m[5]! * b, bz = m[6]! * b, cx = m[8]! * c, cy = m[9]! * c, cz = m[10]! * c;
		item.epoch = item.node.worldEpoch;
		item.x = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
		item.y = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
		item.z = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
		// How far the box's corners reach, stretched and slanted as it is.
		item.r = Math.sqrt(ax * ax + ay * ay + az * az + bx * bx + by * by + bz * bz + cx * cx + cy * cy + cz * cz + 2 * (Math.abs(ax * bx + ay * by + az * bz) + Math.abs(ax * cx + ay * cy + az * cz) + Math.abs(bx * cx + by * cy + bz * cz)));
	};

	scene.update();
	const sets = new Map<string, InstanceSet>();
	const visit = (node: SceneNode): void => {
		const a = node.attachment;
		// On no layer: another batch's own meshes, or a gizmo's.
		if (a?.kind === 'mesh' && node.layerMask !== 0n && (!filter || filter(node))) {
			const geom = a.geometry.value, mat = a.material.value;
			if (
				(geom.topology ?? 'triangles') === 'triangles' && !a.instances && !a.skin && !a.morphWeights?.length && mat.shading !== 'custom' &&
				mat.visible !== false && mat.depthTest !== false && !mat.transmission && renderer._effectiveAlphaMode(mat) !== 'blend'
			) {
				// A mirrored instance would show its inside, so those are drawn apart. So are colors that vertex colors go on.
				const mirrored = determinant(node.worldMatrix) < 0;
				const key = `${idOf(geom)},${mirrored},${a.castShadow},${a.receiveShadow},${mat.vertexColors && geom.colors ? idOf(mat) : lookOf(mat)}`;
				let set = sets.get(key);
				if (!set) sets.set(key, (set = { box: [1, -1].flatMap((s) => geom.bounds.max.map((v, k) => (v + s * geom.bounds.min[k]!) / 2)), items: [], count: 0, tinted: false, mirrored }));
				const item: Item = { node, mesh: a, material: mat, set, epoch: 0, x: 0, y: 0, z: 0, r: 0, state: -1, at: -1, was: -1, color: [...mat.baseColor], from: 0, to: 0 };
				place(item);
				set.tinted ||= !!set.count && set.items[0]!.material !== mat;
				set.count = set.items.push(item);
			}
		}
		node.children.forEach(visit);
	};
	visit(root);

	const group = new SceneNode({ name: 'ather3d:batch' });
	const owned: { release(): void }[] = [], restore: (() => void)[] = [];
	/** Adds a mesh that raycasters pass by (it is on no layer), so that they hit the meshes themselves. */
	const addNode = (geometry: ResourceHandle<GeometryData>, material: ResourceHandle<MaterialData>, { castShadow, receiveShadow }: MeshAttachment, more: Partial<MeshAttachment>, mirrored = false): void =>
		void group.add(new SceneNode({ name: 'ather3d:batch', layerMask: 0n, scale: [mirrored ? -1 : 1, 1, 1], attachment: { kind: 'mesh', geometry, material, castShadow, receiveShadow, ...more } }));
	/** The material for meshes of `mat`'s look in many colors. */
	const tintable = (mat: MaterialData, vertexColors: true | 'instance'): ResourceHandle<MaterialData> => {
		const handle = registerMaterial(scene, 'ather3d:batch', { ...mat, baseColor: [1, 1, 1, mat.baseColor[3]], vertexColors });
		owned.push(handle);
		return handle;
	};
	/** Sets `out` to a box around those shown. */
	const enclose = ({ min, max }: AABB, items: readonly Item[]): void => {
		min.fill(Infinity);
		max.fill(-Infinity);
		for (const { state, x, y, z, r } of items)
			if (state > 0) {
				min[0] = Math.min(min[0], x - r), min[1] = Math.min(min[1], y - r), min[2] = Math.min(min[2], z - r);
				max[0] = Math.max(max[0], x + r), max[1] = Math.max(max[1], y + r), max[2] = Math.max(max[2], z + r);
			}
	};

	/** Makes what draws a set's instances. */
	const instance = (set: InstanceSet): void => {
		const { mesh, material } = set.items[0]!, { count, tinted, mirrored } = set;
		const instances = new Float32Array(count * 16), colors = new Float32Array(tinted ? count * 4 : 0), drawRange: [number, number] = [0, 0];
		const instanceBounds: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
		// The frame before's, once motion blur or temporal antialiasing has asked for them.
		let last: Float32Array | undefined, then: Float32Array, moved = false, reordered = false;
		const lastInstances = (): Float32Array | null => {
			if (!last) (last = instances.slice()), (then = instances.slice()), (moved = false);
			if (!moved) return null;
			for (const { at, was } of set.items) if (at >= 0) for (let k = 0, from = reordered ? was : at, old = from < 0 ? instances : last, o = from < 0 ? at : from; k < 16; k++) then[at + k] = old[o + k]!;
			return then;
		};
		addNode(mesh.geometry, tinted ? tintable(material, 'instance') : mesh.material, mesh, { instances, instanceBounds, drawRange, lastInstances, ...(tinted ? { instanceColors: colors } : {}) }, mirrored);
		const put = ({ node, at, material: { baseColor: c } }: Item, tints: boolean): void => {
			const m = node.worldMatrix;
			for (let k = 0; k < 16; k++) instances[at + k] = m[k]!;
			// The node that draws them mirrors X, and they mirror it back.
			if (mirrored) for (let k = 0; k < 16; k += 4) instances[at + k]! *= -1;
			if (tints) for (let k = 0, o = at / 4; k < 3; k++) colors[o + k] = c[k]!;
		};
		colors.fill(1);
		set.rest = () => void (moved = false);
		set.write = (order, changed, tints) => {
			const { items } = set;
			tints = tinted && (tints || order);
			last?.set(instances);
			moved = changed.length > 0;
			reordered = order;
			let from = 0, to = drawRange[1] * 16;
			if (order) {
				// Those in view first. Shadow passes go on to the others.
				let n = 0;
				for (const i of items) (i.was = i.at), (i.at = i.state === 2 ? n++ * 16 : -1);
				drawRange[0] = n;
				if (mesh.castShadow) for (const i of items) if (i.state === 1) i.at = n++ * 16;
				drawRange[1] = n;
				to = n * 16;
				for (const i of items) if (i.at >= 0) put(i, tints);
			} else {
				from = to;
				to = 0;
				for (const i of changed) if (i.at >= 0) put(i, tints), (from = Math.min(from, i.at)), (to = Math.max(to, i.at + 16));
			}
			if (to > from) {
				backend.writeBuffer(renderer._getOrCreateInstanceBuffer(instances), instances.subarray(from, to), from * 4);
				if (tints) backend.writeBuffer(renderer._getOrCreateInstanceBuffer(colors), colors.subarray(from / 4, to / 4), from);
			}
			enclose(instanceBounds, items);
			if (mirrored) [instanceBounds.min[0], instanceBounds.max[0]] = [-instanceBounds.max[0], -instanceBounds.min[0]];
		};
	};

	interface Merged {
		items: Item[];
		readonly tinted: boolean;
		write(): void;
	}
	const merged: Merged[] = [];
	const merge = (items: Item[]): void => {
		const { mesh, material } = items[0]!;
		const tinted = items.some((i) => i.material !== material);
		const sum = (of: (g: GeometryData) => ArrayLike<number>): number => items.reduce((n, i) => n + of(i.mesh.geometry.value).length, 0);
		const count = sum((g) => g.positions) / 3, positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
		const data: Record<string, Float32Array> = {};
		for (const [name, size, rest] of ATTRIBUTES)
			if ((name === 'colors' && tinted) || items.some((i) => i.mesh.geometry.value[name])) data[name] = new Float32Array(count * size).fill(rest);
		const all = new Uint16Array(sum((g) => g.indices));
		let at = 0, end = 0;
		for (const item of items) {
			const g = item.mesh.geometry.value, { positions: p, normals: n, indices } = g, m = item.node.worldMatrix, s = determinant(m) < 0 ? -1 : 1, flip = s < 0 ? 1 : 0;
			for (const [name, size] of ATTRIBUTES) if (g[name]) data[name]!.set(g[name], at * size);
			for (let k = 0; tinted && k < (p.length / 3) * 4; k++) data['colors']![at * 4 + k] = (k % 4 < 3 ? item.material.baseColor[k % 4]! : 1) * (item.material.vertexColors && g.colors ? g.colors[k]! : 1);
			for (let k = 0; k < p.length; k += 3) {
				// Normals take the matrix's cofactors: the inverse transpose, but for its size.
				const v: number[] = [];
				for (let r = 0; r < 3; r++) {
					positions[at * 3 + k + r] = m[r]! * p[k]! + m[4 + r]! * p[k + 1]! + m[8 + r]! * p[k + 2]! + m[12 + r]!;
					const q = (r + 1) % 3, t = (r + 2) % 3, cofactor = (c: number, d: number): number => m[c + q]! * m[d + t]! - m[c + t]! * m[d + q]!;
					v[r] = s * (cofactor(4, 8) * n[k]! + cofactor(8, 0) * n[k + 1]! + cofactor(0, 4) * n[k + 2]!);
				}
				const len = Math.hypot(...v) || 1;
				for (let r = 0; r < 3; r++) normals[at * 3 + k + r] = v[r]! / len;
			}
			item.from = end;
			for (let k = 0; k < indices.length; k += 3) {
				all[end++] = at + indices[k]!;
				all[end++] = at + indices[k + 1 + flip]!;
				all[end++] = at + indices[k + 2 - flip]!;
			}
			item.to = end;
			at += p.length / 3;
			item.set.items = [];
		}
		const geometry = { ...data, positions, normals, indices: all.slice(), bounds: { min: [0, 0, 0], max: [0, 0, 0] } } as unknown as GeometryData, drawRange: [number, number] = [0, 0];
		const handle = uploadGeometry(scene, renderer, 'ather3d:batch', geometry);
		owned.push(handle);
		addNode(handle, tinted ? tintable(material, true) : mesh.material, mesh, { drawRange });
		const self: Merged = {
			items,
			tinted,
			write() {
				// The triangles of those in view first. Shadow passes go on to the others.
				const out = geometry.indices;
				let n = 0;
				for (const state of [2, 1]) {
					if (state === 2 || mesh.castShadow) for (const i of self.items) if (i.state === state) out.set(all.subarray(i.from, i.to), n), (n += i.to - i.from);
					drawRange[2 - state] = n;
				}
				if (n) backend.writeBuffer(uploadedGeometry(geometry)!.indexBuffer, out.subarray(0, n));
				enclose(geometry.bounds, self.items);
			},
		};
		merged.push(self);
	};

	// Many of a shape, big ones, and what reads the mesh's own space, which merging takes away, are drawn as instances.
	const alike = new Map<string, Item[]>(), batched: Item[] = [];
	let total = 0;
	for (const set of [...sets.values()].sort((a, b) => a.items[0]!.mesh.geometry.value.positions.length - b.items[0]!.mesh.geometry.value.positions.length)) {
		const { items, count } = set, { mesh, material: mat } = items[0]!, vertices = (mesh.geometry.value.positions.length / 3) * count;
		const own = mat.displacementTexture || mat.normalMapType === 'object' || mat.clipCaps || Object.entries(mat).some(([k, v]) => k !== 'envMapTexture' && k.endsWith('Texture') && (v as MaterialData['baseColorTexture'])?.value.cube);
		if (count < instanceFrom && !own && vertices <= Math.min(mergeBelow, 65535) * count && total + vertices <= maxVertices) {
			total += vertices;
			const key = `${lookOf(mat)}${mesh.castShadow}${mesh.receiveShadow}`;
			alike.set(key, [...(alike.get(key) ?? []), ...items]);
		} else if (count > 1) batched.push(...items), instance(set);
		else set.items = [];
	}
	for (const items of alike.values()) {
		// One mesh of its look gains nothing from a copy.
		if (items.length < 2) {
			items[0]!.set.items = [];
			continue;
		}
		batched.push(...items);
		// As many to a draw as 16-bit indices can tell apart.
		let part: Item[] = [], size = 0;
		for (const item of items) {
			const n = item.mesh.geometry.value.positions.length / 3;
			if (size + n > 65535 && part.length) merge(part), (part = []), (size = 0);
			part.push(item);
			size += n;
		}
		merge(part);
	}

	// The renderer passes over meshes whose material is hidden, while a raycaster still sees them.
	const hidden = new Map<ResourceHandle<MaterialData>, ResourceHandle<MaterialData>>();
	for (const { node, mesh } of batched) {
		let h = hidden.get(mesh.material);
		if (!h) hidden.set(mesh.material, (h = registerMaterial(scene, 'ather3d:batched', { ...mesh.material.value, visible: false }))), owned.push(h);
		node.attach({ ...mesh, material: h });
		// The batch reads the mesh's own material, so it holds on to it, unless the mesh is given something else to draw.
		mesh.material.retain();
		const mine = node.attachment;
		restore.push(() => {
			if (node.attachment === mine) node.attach(mesh);
			mesh.material.release();
		});
	}
	scene.root.add(group);

	const recolored = ({ material: { baseColor: c }, color: was }: Item): boolean => {
		if (c[0] === was[0] && c[1] === was[1] && c[2] === was[2]) return false;
		for (let k = 0; k < 3; k++) was[k] = c[k]!;
		return true;
	};
	const eye = createMat4();
	const batch: MeshBatch = {
		meshes: batched.length,
		get draws() {
			return group.children.length;
		},
		update(camera, aspect = 1) {
			scene.update();
			parent = null;
			let see = (_: Item): boolean => true;
			if (camera) {
				camera.updateWorldMatrices();
				const { halfW, halfH, x, y, ortho } = viewExtent(camera, aspect), { near, far } = camera.attachment as { near: number; far: number }, e = eye;
				invertMat4(e, camera.worldMatrix);
				// How far a sphere's middle may be past a side, for its radius. (A little more, for temporal antialiasing's shifts.)
				const w = ortho ? 1.01 : Math.hypot(1, halfW) * 1.01, h = ortho ? 1.01 : Math.hypot(1, halfH) * 1.01;
				see = (i) => {
					const d = -(e[2]! * i.x + e[6]! * i.y + e[10]! * i.z + e[14]!), k = ortho ? 1 : d;
					return d + i.r > near && d - i.r < far && Math.abs(e[0]! * i.x + e[4]! * i.y + e[8]! * i.z + e[12]! - x) - halfW * k < i.r * w && Math.abs(e[1]! * i.x + e[5]! * i.y + e[9]! * i.z + e[13]! - y) - halfH * k < i.r * h;
				};
			}
			/** Whether what is seen of `item` has changed. */
			const look = (item: Item): boolean => {
				const { node, material, state } = item;
				item.state = node.visible && material.visible !== false && inScene(node.parent) ? (see(item) ? 2 : 1) : 0;
				return item.state !== state;
			};
			for (const m of merged) {
				let order = false, left = false;
				for (const item of m.items) {
					if (item.node.worldEpoch !== item.epoch || (m.tinted && recolored(item))) {
						// It moves: from now on, it is an instance.
						const { set } = item;
						set.items.push(item);
						if (!set.write) instance(set);
						item.epoch = item.from = item.state = -1;
						left = true;
					} else if (look(item)) order = true;
				}
				if (left) m.items = m.items.filter((i) => i.from >= 0);
				if (left || order) m.write();
			}
			for (const set of sets.values()) {
				if (!set.write || !set.items.length) continue;
				const changed: Item[] = [];
				let order = false, tints = false;
				for (const item of set.items) {
					let moved = item.node.worldEpoch !== item.epoch;
					if (moved) place(item);
					if (set.tinted && recolored(item)) moved = tints = true;
					if (look(item)) order = true;
					if (moved) changed.push(item);
				}
				if (order || changed.length) set.write(order, changed, tints);
				else set.rest!();
			}
		},
		dispose() {
			for (const fn of restore.splice(0)) fn();
			group.dispose();
			for (const h of owned.splice(0)) h.release();
			merged.length = 0;
			sets.clear();
		},
		[DISPOSE_SYMBOL]() {
			batch.dispose();
		},
	};
	batch.update();
	return batch;
}
