import type { GeometryData } from '../core/index.ts';
import { computeAABBFromPositions } from '../math/index.ts';

/** @internal Lists of numbers as geometry. */
export const finish = (positions: number[], normals: number[], uvs: number[], indices: number[]): GeometryData => {
	const pos = new Float32Array(positions);
	return {
		positions: pos,
		normals: new Float32Array(normals),
		uvs: new Float32Array(uvs),
		indices: positions.length / 3 > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
		bounds: computeAABBFromPositions(pos),
	};
};
