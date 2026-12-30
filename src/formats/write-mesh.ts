// STL and PLY files: one mesh, for printers and scanning tools.
import type { SceneNode } from '../core/index.ts';
import { placedMeshes, sayer, srgb, type ExportOptions } from './written.ts';

/**
 * Writes the meshes under `root` as a binary STL file, where they are in the world. STL has shapes only, and no unit:
 * most printing programs take it for millimeters, so `scale: 1000` suits a scene in meters. For the pose skinned
 * meshes have now, pass `posedCopy(node).node`.
 */
export function exportSTL(root: SceneNode, options: ExportOptions & { readonly scale?: number } = {}): Uint8Array {
	const warn = sayer(options), { scale = 1 } = options, meshes = [...placedMeshes(root, warn)].filter(({ geometry: { topology = 'triangles' } }) => topology === 'triangles' || warn(`STL has no ${topology}`));
	const count = meshes.reduce((n, m) => n + Math.floor(m.indices.length / 3), 0), out = new Uint8Array(84 + count * 50), v = new DataView(out.buffer);
	v.setUint32(80, count, true);
	let o = 84;
	for (const { positions: p, indices } of meshes) for (let i = 0; i + 2 < indices.length; i += 3) {
		const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((axis) => p[indices[i + k]! * 3 + axis]! * scale)) as [number[], number[], number[]];
		const n = [0, 1, 2].map((k) => { const [s, t] = [(k + 1) % 3, (k + 2) % 3]; return (b[s]! - a[s]!) * (c[t]! - a[t]!) - (b[t]! - a[t]!) * (c[s]! - a[s]!); }), long = Math.hypot(...n) || 1;
		[...n.map((x) => x / long), ...a, ...b, ...c].forEach((x, k) => v.setFloat32(o + k * 4, x, true));
		o += 50;
	}
	return out;
}

/**
 * Writes the meshes under `root` as one binary PLY file, where they are in the world: points, normals, UVs, vertex
 * colors (or the materials' plain ones) and triangles. Points alone make a cloud.
 */
export function exportPLY(root: SceneNode, options: ExportOptions = {}): Uint8Array {
	const warn = sayer(options), meshes = [...placedMeshes(root, warn)].filter(({ geometry: { topology } }) => topology !== 'lines' || warn('PLY has no lines'));
	const count = meshes.reduce((n, m) => n + m.positions.length / 3, 0), solid = meshes.filter((m) => m.geometry.topology !== 'points'), faces = solid.reduce((n, m) => n + Math.floor(m.indices.length / 3), 0), uvs = meshes.some((m) => m.geometry.uvs);
	const head = new TextEncoder().encode(['ply', 'format binary_little_endian 1.0', `element vertex ${count}`, ...['x', 'y', 'z', 'nx', 'ny', 'nz', ...(uvs ? ['s', 't'] : [])].map((n) => `property float ${n}`), ...['red', 'green', 'blue', 'alpha'].map((n) => `property uchar ${n}`), ...(faces ? [`element face ${faces}`, 'property list uchar uint vertex_indices'] : []), 'end_header', ''].join('\n'));
	const row = uvs ? 36 : 28, out = new Uint8Array(head.length + count * row + faces * 13), v = new DataView(out.buffer);
	out.set(head);
	let o = head.length, first = 0;
	for (const { positions: p, normals: n, geometry: g, material } of meshes) for (let i = 0; i < p.length / 3; i++, o += row) {
		const color = [0, 1, 2, 3].map((k) => (material.baseColor?.[k] ?? 1) * (material.vertexColors === true ? g.colors?.[i * 4 + k] ?? 1 : 1));
		[p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!, n[i * 3]!, n[i * 3 + 1]!, n[i * 3 + 2]!, ...(uvs ? [g.uvs?.[i * 2] ?? 0, 1 - (g.uvs?.[i * 2 + 1] ?? 1)] : [])].forEach((x, k) => v.setFloat32(o + k * 4, x, true));
		out.set(color.map((c, k) => Math.round(255 * Math.min(1, Math.max(0, k < 3 ? srgb(c) : c)))), o + row - 4);
	}
	for (const m of meshes) {
		if (m.geometry.topology !== 'points') for (let i = 0; i + 2 < m.indices.length; i += 3, o += 13) {
			out[o] = 3;
			for (let k = 0; k < 3; k++) v.setUint32(o + 1 + k * 4, first + m.indices[i + k]!, true);
		}
		first += m.positions.length / 3;
	}
	return out;
}
