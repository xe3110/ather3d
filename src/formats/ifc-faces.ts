// Faces of IFC files that aren't flat. Loaded on demand.
import { meshFace } from './brep.ts';
import type { Solid } from './csg.ts';
import type { Exact } from './exact.ts';
import { exactFaces } from './exact-faces.ts';
import type { Grown } from './faces.ts';
import type { Ref, Things } from './part21.ts';

/** @internal Adds faces to a solid, as triangles. */
export function addFaces(faces: Ref[], out: Solid, exact: Exact, things: Things, angle: () => number, warn: (message: string) => void): void {
	const to: Grown = { positions: [], normals: [], indices: [] }, from = out.points.length;
	for (const { face, off } of exactFaces(exact, things, 0, angle, warn)({ id: 0, type: 'CLOSEDSHELL', args: [faces] })) meshFace(face, to, off);
	for (let i = 0; i < to.positions.length; i += 3) out.points.push([to.positions[i]!, to.positions[i + 1]!, to.positions[i + 2]!]);
	for (const i of to.indices) out.tris.push(from + i);
}
