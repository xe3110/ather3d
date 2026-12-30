// What the exporters share.
import type { GeometryData, MaterialData, MeshAttachment, SceneNode, TextureData } from '../core/index.ts';
import { createMat4, multiplyMat4, normalMatrixFromMat4, type Mat4 } from '../math/index.ts';
import { encodePNG } from './png.ts';

export interface ExportOptions {
	/** Called for each thing the format has no place for (default `console.warn`). */
	readonly onWarning?: (message: string) => void;
}
/** @internal Says each thing once. */
export const sayer = (options: ExportOptions): ((message: string) => void) => {
	const said = new Set<string>();
	return (message) => void (said.has(message) || (said.add(message), (options.onWarning ?? console.warn)(`ather3d: ${message}`)));
};
/** @internal Brings where nodes are up to date. A `posedCopy()` has its places set, and stays as it is. */
export const settle = (root: SceneNode): void => {
	let top = root;
	while (top.parent) top = top.parent;
	if (!top.children.some((c) => c.parent !== top)) top.updateWorldMatrices();
};
/** @internal A node's instances' matrices, or `undefined`. */
export const instancesOf = (a: MeshAttachment): Float32Array[] | undefined => {
	const all = a.placed?.() ?? a.instances;
	return all && Array.from({ length: a.drawRange?.[0] ?? all.length / 16 }, (_, i) => all.slice(i * 16, i * 16 + 16));
};
/** @internal */
export const shows = (node: SceneNode): boolean => node.visible && node.layerMask !== 0n;
/** @internal One mesh, or one of its instances, where it is in the world. */
export interface Placed {
	readonly name: string;
	readonly geometry: GeometryData;
	readonly material: MaterialData;
	readonly positions: Float32Array;
	readonly normals: Float32Array;
	/** Its triangles, turned about where the mesh is mirrored. */
	readonly indices: ArrayLike<number>;
}
/** @internal Every mesh that shows under `root`, with points as the world has them. */
export function* placedMeshes(root: SceneNode, warn: (message: string) => void): Generator<Placed> {
	settle(root);
	const todo = [root];
	for (let node = todo.pop(); node; node = todo.pop()) {
		if (!shows(node)) continue;
		todo.push(...[...node.children].reverse());
		const a = node.attachment;
		if (a?.kind !== 'mesh') continue;
		const geometry = a.geometry.value, { positions: p, normals: n, topology = 'triangles' } = geometry;
		if (topology === 'sprite') {
			warn('sprites are left out');
			continue;
		}
		if (a.skin || a.morphWeights?.length) warn('meshes with skins and morph targets are written as they rest: pass posedCopy(node).node for the pose they have now');
		for (const own of instancesOf(a) ?? [undefined]) {
			const m: Mat4 = own ? multiplyMat4(createMat4(), node.worldMatrix, own) : node.worldMatrix, t = normalMatrixFromMat4(createMat4(), m), positions = new Float32Array(p.length), normals = new Float32Array(p.length);
			for (let i = 0; i < p.length; i += 3) {
				const [x, y, z, u, v, w] = [p[i]!, p[i + 1]!, p[i + 2]!, n[i]!, n[i + 1]!, n[i + 2]!], turned = [0, 1, 2].map((k) => t[k]! * u + t[4 + k]! * v + t[8 + k]! * w), long = Math.hypot(...turned) || 1;
				for (let k = 0; k < 3; k++) (positions[i + k] = m[k]! * x + m[4 + k]! * y + m[8 + k]! * z + m[12 + k]!), (normals[i + k] = turned[k]! / long);
			}
			const mirrored = topology === 'triangles' && m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!) < 0;
			yield { name: node.name, geometry, material: a.material.value, positions, normals, indices: mirrored ? geometry.indices.map((_, i) => geometry.indices[i % 3 === 1 ? i + 1 : i % 3 === 2 ? i - 1 : i]!) : geometry.indices };
		}
	}
}
/** @internal A linear color as sRGB. */
export const srgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
/** @internal A picture as a PNG file, or nothing when it is of a kind that can't be. */
export const pictureOf = (tex: TextureData, slot: string, warn: (message: string) => void): Promise<Uint8Array> | undefined =>
	tex.data instanceof Uint8Array && tex.format.startsWith('rgba8') && !tex.cube && tex.data.length >= tex.width * tex.height * 4 ? encodePNG(tex.width, tex.height, tex.data.subarray(0, tex.width * tex.height * 4)) : void warn(`${slot}: only 8-bit RGBA pictures can be written, so this one is left out`);
/** @internal Roughness as physically based materials have it, from shininess where there is only that. */
export const roughnessOf = (m: MaterialData): number => (m.shading === 'phong' ? Math.sqrt(2 / ((m.shininess ?? 30) + 2)) : m.shading === undefined || m.shading === 'pbr' || m.shading === 'physical' ? m.roughness ?? 0.5 : 1);
