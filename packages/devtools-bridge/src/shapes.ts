// The shapes past box and sphere: loaded when an agent first makes one.
import type { GeometryData } from 'ather3d/core';
import { bevelEdges, createCapsuleGeometry, createConeGeometry, createCylinderGeometry, createDiscGeometry, createExtrudeGeometry, createLatheGeometry, createPlaneGeometry, createTorusGeometry, createTubeGeometry } from 'ather3d/shapes';
import { SHAPES, type GeometryPrimitive, type ShapeName } from './protocol.ts';

const SIMPLE: Record<ShapeName, (...a: never[]) => GeometryData> = { plane: createPlaneGeometry, disc: createDiscGeometry, cylinder: createCylinderGeometry, cone: createConeGeometry, torus: createTorusGeometry, capsule: createCapsuleGeometry };

export function makeShape(spec: Exclude<GeometryPrimitive, { primitive: 'box' | 'sphere' | 'join' | 'cut' | 'common' }>): GeometryData {
	switch (spec.primitive) {
		case 'lathe': return createLatheGeometry(spec.points, spec.segments, spec.arc);
		case 'tube': return createTubeGeometry(spec.path.map((p) => [...p]), spec.radius, spec.radialSegments, spec.closed);
		case 'extrude': return createExtrudeGeometry(spec.outline, { depth: spec.depth ?? 1, holes: spec.holes ?? [], ...(spec.bevel ? { bevel: bevelEdges(spec.bevel) } : {}) });
		default: {
			const own = spec as unknown as Record<string, never>;
			return SIMPLE[spec.primitive](...Object.entries(SHAPES[spec.primitive]).map(([k, v]) => own[k] ?? (v as never)));
		}
	}
}
