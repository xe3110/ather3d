// What drawing points and sprites needs: their vertex code, sprite bounds, and the geometry instanced points draw
// from. Free of runtime imports from modules the app loads up front, so that
// loadGLTF() can load it on demand (a chunk importing modules the app loads up front would split those out).
import type { GeometryData } from '../core/index.ts';
import type { AABB, Mat4 } from '../math/index.ts';
import type { PrimitiveShaderCode, PrimitiveVertexCode } from '../shading/index.ts';
import { GLSL_UNIFORMS, LIGHT_AXES_GLSL, LIGHT_AXES_WGSL, SHADOW_UNIFORMS_GLSL, VI, cornerIndices, regather } from './shared.ts';

// Each sets the vertex outputs from `worldMat` (the mesh's world matrix times its instance matrix).
// Points: the corner (vertex index 0 to 3 of the quad) offsets the projected point by `u_pointSize` pixels, scaled
// by `height ÷ 2 ÷ depth` when it shrinks with distance (a positive `u_pointSize`) under a perspective camera.
const POINTS_WGSL = `let worldP = worldMat * vec4f(in.pos, 1.0);
  let c = frame.viewProj * worldP;
  let q = vec2f(select(-1.0, 1.0, (vi & 3u) == 1u || (vi & 3u) == 2u), select(-1.0, 1.0, (vi & 3u) >= 2u));
  var px = abs(mat.u_pointSize);
  if (mat.u_pointSize > 0.0 && frame.viewport.z > 0.5) { px = px * frame.viewport.y * 0.5 / c.w; }
  out.clipPos = vec4f(c.xy + q * px / frame.viewport.xy * c.w, c.zw);
  out.worldPos = worldP.xyz;
  out.normal = cross(frame.cameraRight.xyz, frame.cameraUp.xyz);
  out.uv = vec2f(q.x, -q.y) * 0.5 + 0.5;`;
const POINTS_GLSL = `vec4 worldP = worldMat * vec4(a_pos, 1.0);
  vec4 c = u_viewProj * worldP;
  vec2 q = vec2((gl_VertexID & 3) == 1 || (gl_VertexID & 3) == 2 ? 1.0 : -1.0, (gl_VertexID & 3) >= 2 ? 1.0 : -1.0);
  float px = abs(u_pointSize);
  if (u_pointSize > 0.0 && u_viewport.z > 0.5) px *= u_viewport.y * 0.5 / c.w;
  gl_Position = vec4(c.xy + q * px / u_viewport.xy * c.w, c.zw);
  v_worldPos = worldP.xyz;
  v_normal = cross(u_cameraRight.xyz, u_cameraUp.xyz);
  v_uv = vec2(q.x, -q.y) * 0.5 + 0.5;`;
// Sprites, as Three.js draws them: the quad's XY, scaled by the world matrix's X and Y scale and turned by
// `u_rotation` and by its instance's own turn about Z, laid out along the camera's right and up vectors from the mesh's origin. One that keeps its size on
// screen (a negative `u_pointSize`) is scaled by its depth, which only a perspective camera's clip w holds.
const spriteWGSL = (worldMat: string, turn: string): string => `let ctr = ${worldMat} * vec4f(0.0, 0.0, 0.0, 1.0);
  var a = in.pos.xy * vec2f(length(${worldMat}[0].xyz), length(${worldMat}[1].xyz));
  let turn = ${turn};
  let cs = cos(turn);
  let sn = sin(turn);
  a = vec2f(cs * a.x - sn * a.y, sn * a.x + cs * a.y);
  if (mat.u_pointSize < 0.0) { a = a * (frame.viewProj * ctr).w; }
  let worldP = vec4f(ctr.xyz + frame.cameraRight.xyz * a.x + frame.cameraUp.xyz * a.y, 1.0);
  out.worldPos = worldP.xyz;
  out.normal = cross(frame.cameraRight.xyz, frame.cameraUp.xyz);
  out.uv = in.uv;
  out.clipPos = frame.viewProj * worldP;`;
const spriteGLSL = (worldMat: string, turn: string): string => `vec4 ctr = ${worldMat} * vec4(0.0, 0.0, 0.0, 1.0);
  vec2 a = a_pos.xy * vec2(length(${worldMat}[0].xyz), length(${worldMat}[1].xyz));
  float turn = ${turn};
  float cs = cos(turn);
  float sn = sin(turn);
  a = vec2(cs * a.x - sn * a.y, sn * a.x + cs * a.y);
  if (u_pointSize < 0.0) a *= (u_viewProj * ctr).w;
  vec4 worldP = vec4(ctr.xyz + u_cameraRight.xyz * a.x + u_cameraUp.xyz * a.y, 1.0);
  v_worldPos = worldP.xyz;
  v_normal = cross(u_cameraRight.xyz, u_cameraUp.xyz);
  v_uv = a_uv;
  gl_Position = u_viewProj * worldP;`;
/** @internal A sprite's vertex lines, from its matrix and its turn (in the shader's own language). */
export const spriteBody = (wgsl: boolean, worldMat: string, turn: string): string => (wgsl ? spriteWGSL : spriteGLSL)(worldMat, turn);

/** A cube about a sprite's origin that holds its quad (`bounds`, in its XY plane) turned any way, scaled as `world` scales X and Y. */
export function spriteBounds(bounds: AABB, world: Mat4): AABB {
	const r = Math.hypot(Math.max(-bounds.min[0], bounds.max[0]), Math.max(-bounds.min[1], bounds.max[1]));
	const len = (o: number): number => Math.hypot(world[o]!, world[o + 1]!, world[o + 2]!) || 1;
	// The world AABB scales each axis by its own column: this cube reaches r · max(sx, sy) along every one.
	const e = r * Math.max(len(0), len(4));
	const ex = e / len(0), ey = e / len(4), ez = e / len(8);
	return { min: [-ex, -ey, -ez], max: [ex, ey, ez] };
}

// A point's shadow: a square as wide as the camera draws it. Attenuated points are as wide anywhere (their pixels
// shrink as their depth grows), so only fixed-size points depend on where the camera is.
const POINT_HALF_WGSL = 'select(abs(cm.w), frame.viewport.y * 0.5, mat.u_pointSize > 0.0 && frame.viewport.z > 0.5)';
const POINTS_SHADOW_WGSL = `let worldP = worldMat * vec4f(in.pos, 1.0);
  let cm = frame.viewProj * worldP;
  let q = vec2f(select(-1.0, 1.0, (vi & 3u) == 1u || (vi & 3u) == 2u), select(-1.0, 1.0, (vi & 3u) >= 2u));
  let r = 0.5 * abs(mat.u_pointSize) * ${POINT_HALF_WGSL} / frame.viewport.w;
  ${LIGHT_AXES_WGSL}
  let c0 = L * worldP;
  let c = vec4f(c0.xy + q * r * ax, c0.zw);
  out.uv = vec2f(q.x, -q.y) * 0.5 + 0.5;`;
const POINTS_SHADOW_GLSL = `vec4 worldP = worldMat * vec4(a_pos, 1.0);
  vec4 cm = u_viewProj * worldP;
  vec2 q = vec2((gl_VertexID & 3) == 1 || (gl_VertexID & 3) == 2 ? 1.0 : -1.0, (gl_VertexID & 3) >= 2 ? 1.0 : -1.0);
  float r = 0.5 * abs(u_pointSize) * (u_pointSize > 0.0 && u_viewport.z > 0.5 ? u_viewport.y * 0.5 : abs(cm.w)) / u_viewport.w;
  ${LIGHT_AXES_GLSL}
  vec4 c0 = L * worldP;
  vec4 c = vec4(c0.xy + q * r * ax, c0.zw);
  v_uv = vec2(q.x, -q.y) * 0.5 + 0.5;`;


/** The vertex code of points and sprites, for the main pass or (points) a shadow caster. */
export const primitiveVertex: { readonly points: PrimitiveVertexCode; readonly sprite: PrimitiveVertexCode } = {
	points: (wgsl, shadow): PrimitiveShaderCode =>
		shadow
			? wgsl ? { decl: VI, body: POINTS_SHADOW_WGSL } : { decl: SHADOW_UNIFORMS_GLSL, body: POINTS_SHADOW_GLSL }
			: wgsl ? { decl: VI, body: POINTS_WGSL } : { decl: GLSL_UNIFORMS, body: POINTS_GLSL },
	sprite: (wgsl): PrimitiveShaderCode => (wgsl ? { decl: '', body: spriteBody(true, 'worldMat', 'mat.u_rotation + atan2(instMat[0].y, instMat[0].x)') } : { decl: GLSL_UNIFORMS, body: spriteBody(false, 'worldMat', 'u_rotation + atan(instMat[0].y, instMat[0].x)') }),
};

const _corners = new WeakMap<GeometryData, GeometryData>();

/**
 * The geometry an instanced mesh's points draw from (made once, then kept): each point held once per quad corner,
 * 6 indices a quad, so one draw covers every point of every instance. It deforms as the points do.
 */
export function pointCorners(geom: GeometryData): GeometryData {
	let made = _corners.get(geom);
	if (!made) {
		const idx = geom.indices;
		const order = new Uint32Array(idx.length * 4);
		for (let i = 0; i < order.length; i++) order[i] = idx[i >> 2]!;
		_corners.set(geom, (made = regather(geom, order, cornerIndices(idx.length))));
	}
	return made;
}
