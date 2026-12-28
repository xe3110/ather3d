// Code points, sprites and wide lines share: shader strings, and the copies of a geometry they draw from. Free of
// runtime imports, so either kind's code can load alone.
import type { GeometryData } from '../core/index.ts';

/** The vertex shader's extra GLSL uniforms. */
export const GLSL_UNIFORMS = '\nuniform vec4 u_viewport;\nuniform vec4 u_cameraRight;\nuniform vec4 u_cameraUp;\nuniform float u_pointSize;\nuniform float u_rotation;';

// Shadow casters see the camera's view-projection in `viewProj`, and the light's in `lightViewProj`. A point or a line
// casts the shadow of the size the camera draws it: that size in pixels, at its depth, in world units (pixels
// ÷ `viewport.w` × depth), laid out facing the light. Moving a light-space clip position by a world distance moves
// it by that distance times the length of the light matrix's row for each axis (`ax`), whatever its depth.
export const LIGHT_AXES_WGSL = `let L = frame.lightViewProj;
  let ax = vec2f(length(vec3f(L[0].x, L[1].x, L[2].x)), length(vec3f(L[0].y, L[1].y, L[2].y)));`;
export const LIGHT_AXES_GLSL = `mat4 L = u_lightViewProj;
  vec2 ax = vec2(length(vec3(L[0].x, L[1].x, L[2].x)), length(vec3(L[0].y, L[1].y, L[2].y)));`;
/** A shadow caster's extra GLSL uniforms: the camera's view-projection and viewport, and the size. */
export const SHADOW_UNIFORMS_GLSL = '\nuniform mat4 u_viewProj;\nuniform vec4 u_viewport;\nuniform float u_pointSize;';
/** The WGSL vertex index parameter. A quad's corner is the index modulo 4 (its 6 indices, or 4 vertices a corner each). */
export const VI = ', @builtin(vertex_index) vi: u32';

/** A quad's indices for `quads` quads whose corners are vertices `4q` to `4q + 3`. */
export function cornerIndices(quads: number): Uint16Array | Uint32Array {
	const out = quads * 4 > 65536 ? new Uint32Array(quads * 6) : new Uint16Array(quads * 6);
	for (let q = 0; q < quads; q++) out.set([4 * q, 4 * q + 1, 4 * q + 2, 4 * q, 4 * q + 2, 4 * q + 3], q * 6);
	return out;
}

/**
 * The geometry with vertex `order[i]` of `geom` as its vertex `i`: every per-vertex array (positions, normals, UVs,
 * colors, joints and weights, and the morph targets' deltas), so the copy deforms as `geom` does.
 */
export function regather(geom: GeometryData, order: Uint32Array, indices: Uint16Array | Uint32Array, lineDistances?: Float32Array): GeometryData {
	const vertices = Math.floor(geom.positions.length / 3);
	const pick = <A extends Float32Array | Uint16Array>(a: A | undefined): A | undefined => {
		if (!a) return undefined;
		const n = Math.round(a.length / vertices);
		const out = new (a.constructor as new (length: number) => A)(order.length * n);
		for (let i = 0; i < order.length; i++) out.set(a.subarray(order[i]! * n, order[i]! * n + n), i * n);
		return out;
	};
	const optional = { uvs: pick(geom.uvs), uvs1: pick(geom.uvs1), uvs2: pick(geom.uvs2), uvs3: pick(geom.uvs3), moreUVs: pick(geom.moreUVs), allUVs: pick(geom.allUVs), colors: pick(geom.colors), joints: pick(geom.joints), weights: pick(geom.weights), lineDistances };
	return {
		positions: pick(geom.positions)!,
		normals: pick(geom.normals)!,
		...(Object.fromEntries(Object.entries(optional).filter(([, v]) => v)) as Partial<GeometryData>),
		...(geom.morphTargets
			? { morphTargets: geom.morphTargets.map((t) => ({ ...t, ...(t.positions ? { positions: pick(t.positions)! } : {}), ...(t.normals ? { normals: pick(t.normals)! } : {}), ...(t.colors ? { colors: pick(t.colors)! } : {}) })) }
			: {}),
		indices,
		topology: geom.topology ?? 'triangles',
		bounds: geom.bounds,
	};
}
