// Lines wider than a pixel, as wide as world units, or dashed: their vertex code, shadow casters and the geometry of
// their segments.
// `useWideLines()` registers them.
import type { GeometryData } from '../core/index.ts';
import type { PrimitiveShaderCode, PrimitiveVertexCode } from '../shading/index.ts';
import { instanceNormal } from '../shading/instance-normal.ts';
import { GLSL_UNIFORMS, LIGHT_AXES_GLSL, LIGHT_AXES_WGSL, SHADOW_UNIFORMS_GLSL, VI, cornerIndices, regather } from './shared.ts';

// Half its width in world units, at clip position `cm` in the camera's view.
const halfWorld = (wgsl: boolean, cm: string): string =>
	wgsl
		? `select(0.5 * abs(mat.u_pointSize) * abs(${cm}.w) / frame.viewport.w, 0.5 * mat.u_pointSize, mat.u_pointSize > 0.0)`
		: `(u_pointSize > 0.0 ? 0.5 * u_pointSize : 0.5 * abs(u_pointSize) * abs(${cm}.w) / u_viewport.w)`;

// Wide lines: a quad a segment (one an instance), its corners 0 and 3 at the segment's start and 1 and 2 at its end,
// pushed out sideways by half the width and past each end by as much, for round ends. Ends behind the camera's near
// plane (z < 0, or z > w with reverse Z) are first trimmed to it, so the segment keeps its direction on screen.
const trim = (wgsl: boolean, a: string, b: string, reverse: string): string =>
	wgsl
		? `var ta = 0.0;
  var tb = 1.0;
  if (${reverse} > 0.5) {
    let da = select(${a}.z, ${a}.w - ${a}.z, ${reverse} > 1.5);
    let db = select(${b}.z, ${b}.w - ${b}.z, ${reverse} > 1.5);
    if (da < 0.0 && db > 0.0) { ta = da / (da - db); }
    if (db < 0.0 && da > 0.0) { tb = da / (da - db); }
  }`
		: `float ta = 0.0;
  float tb = 1.0;
  if (${reverse} > 0.5) {
    float da = ${reverse} > 1.5 ? ${a}.w - ${a}.z : ${a}.z;
    float db = ${reverse} > 1.5 ? ${b}.w - ${b}.z : ${b}.z;
    if (da < 0.0 && db > 0.0) ta = da / (da - db);
    if (db < 0.0 && da > 0.0) tb = da / (da - db);
  }`;
const LINES_WGSL = (colors: boolean): string => `let e = select(0.0, 1.0, (vi & 3u) == 1u || (vi & 3u) == 2u);
  let side = select(-1.0, 1.0, (vi & 3u) >= 2u);
  let wa = worldMat * vec4f(in.pos, 1.0);
  let wb = worldMat * vec4f(posB, 1.0);
  let a = frame.viewProj * wa;
  let b = frame.viewProj * wb;
  ${trim(true, 'a', 'b', 'frame.viewport.z')}
  let ca = mix(a, b, ta);
  let cb = mix(a, b, tb);
  let hs = frame.viewport.xy * 0.5;
  let pa = ca.xy / ca.w * hs;
  let pb = cb.xy / cb.w * hs;
  let len = length(pb - pa);
  let dir = select(vec2f(1.0, 0.0), (pb - pa) / len, len > 1e-6);
  let t = mix(ta, tb, e);
  let c = select(ca, cb, e > 0.5);
  var hw = 0.5 * abs(mat.u_pointSize);
  if (mat.u_pointSize > 0.0) { hw = hw * frame.viewport.w / c.w; }
  let off = (vec2f(-dir.y, dir.x) * side + dir * (e * 2.0 - 1.0)) * hw;
  out.clipPos = vec4f(c.xy + off / hs * c.w, c.zw);
  out.worldPos = mix(wa, wb, t).xyz;
  out.normal = normalize((obj.normalMatrix * (instMat * vec4f(${instanceNormal('in.normal', 'vec3f')}, 0.0))).xyz);
  out.uv = mix(in.uv, uvB, t);${colors ? '\n  out.color = mix(in.color, colorB, t);' : ''}
  out.lc = vec4f(side, mix(-hw, len + hw, e), len, hw) * c.w;
  out.ld = vec4f(ca.w, cb.w, mix(dist.x, dist.y, ta), mix(dist.x, dist.y, tb)) * c.w;
  out.lw = c.w;`;
const LINES_GLSL = (colors: boolean): string => `float e = (gl_VertexID & 3) == 1 || (gl_VertexID & 3) == 2 ? 1.0 : 0.0;
  float side = (gl_VertexID & 3) >= 2 ? 1.0 : -1.0;
  vec4 wa = worldMat * vec4(a_pos, 1.0);
  vec4 wb = worldMat * vec4(a_posB, 1.0);
  vec4 a = u_viewProj * wa;
  vec4 b = u_viewProj * wb;
  ${trim(false, 'a', 'b', 'u_viewport.z')}
  vec4 ca = mix(a, b, ta);
  vec4 cb = mix(a, b, tb);
  vec2 hs = u_viewport.xy * 0.5;
  vec2 pa = ca.xy / ca.w * hs;
  vec2 pb = cb.xy / cb.w * hs;
  float len = length(pb - pa);
  vec2 dir = len > 1e-6 ? (pb - pa) / len : vec2(1.0, 0.0);
  float t = mix(ta, tb, e);
  vec4 c = e > 0.5 ? cb : ca;
  float hw = 0.5 * abs(u_pointSize);
  if (u_pointSize > 0.0) hw *= u_viewport.w / c.w;
  vec2 off = (vec2(-dir.y, dir.x) * side + dir * (e * 2.0 - 1.0)) * hw;
  gl_Position = vec4(c.xy + off / hs * c.w, c.zw);
  v_worldPos = mix(wa, wb, t).xyz;
  v_normal = normalize((u_normalMatrix * (instMat * vec4(${instanceNormal('a_normal', 'vec3')}, 0.0))).xyz);
  v_uv = mix(a_uv, a_uvB, t);${colors ? '\n  v_color = mix(a_color, a_colorB, t);' : ''}
  v_lc = vec4(side, mix(-hw, len + hw, e), len, hw) * c.w;
  v_ld = vec4(ca.w, cb.w, mix(a_dist.x, a_dist.y, ta), mix(a_dist.x, a_dist.y, tb)) * c.w;
  v_lw = c.w;`;
// Dashes: how far along the line a fragment is, from how far along the segment it is on screen (`along` of `len`,
// clamped to the segment, so round ends belong to its end dash), made perspective correct by the clip w of its ends
// (ld.x, ld.y), between their distances (ld.z, ld.w); in gaps of the pattern, nothing is drawn.
const dash = (wgsl: boolean, along: string, len: string, ld: string): string =>
	wgsl
		? `
  if (mat.u_dashSize > 0.0) {
    let ld = ${ld};
    let s = clamp(${along} / max(${len}, 1e-6), 0.0, 1.0);
    let dd = mix(ld.z, ld.w, s * ld.x / max(s * ld.x + (1.0 - s) * ld.y, 1e-12)) * mat.u_dashScale + mat.u_dashOffset;
    let tot = mat.u_dashSize + mat.u_gapSize;
    if (dd - tot * floor(dd / tot) > mat.u_dashSize) { discard; }
  }`
		: `
  if (u_dashSize > 0.0) {
    vec4 ld = ${ld};
    float s = clamp(${along} / max(${len}, 1e-6), 0.0, 1.0);
    float dd = mix(ld.z, ld.w, s * ld.x / max(s * ld.x + (1.0 - s) * ld.y, 1e-12)) * u_dashScale + u_dashOffset;
    float tot = u_dashSize + u_gapSize;
    if (dd - tot * floor(dd / tot) > u_dashSize) discard;
  }`;
// Interpolated without perspective (the w-scaled values ÷ w): across, from −1 to 1; along, in pixels from the
// segment's start; its length; half its width. Past either end, only the round cap is drawn.
const LINE_CAP_WGSL = `
  let lq = in.lc / in.lw;
  let past = max(-lq.y, lq.y - lq.z);
  if (past > 0.0 && past * past + lq.x * lq.x * lq.w * lq.w > lq.w * lq.w) { discard; }${dash(true, 'lq.y', 'lq.z', 'in.ld / in.lw')}`;
const LINE_CAP_GLSL = `
  vec4 lq = v_lc / v_lw;
  float past = max(-lq.y, lq.y - lq.z);
  if (past > 0.0 && past * past + lq.x * lq.x * lq.w * lq.w > lq.w * lq.w) discard;${dash(false, 'lq.y', 'lq.z', 'v_ld / v_lw')}`;
// A wide line's shadow: the same quad, as wide in world units as the camera draws each end, in the light's view
// (whose shadow maps keep standard depth, so ends behind the light, z < 0, are trimmed).
const LINES_SHADOW_WGSL = `let e = select(0.0, 1.0, (vi & 3u) == 1u || (vi & 3u) == 2u);
  let side = select(-1.0, 1.0, (vi & 3u) >= 2u);
  let wa = worldMat * vec4f(in.pos, 1.0);
  let wb = worldMat * vec4f(posB, 1.0);
  let h = mix(${halfWorld(true, '(frame.viewProj * wa)')}, ${halfWorld(true, '(frame.viewProj * wb)')}, e);
  ${LIGHT_AXES_WGSL}
  let la = L * wa;
  let lb = L * wb;
  ${trim(true, 'la', 'lb', '1.0')}
  let ca = mix(la, lb, ta);
  let cb = mix(la, lb, tb);
  let d = cb.xy / cb.w / ax - ca.xy / ca.w / ax;
  let dir = select(vec2f(1.0, 0.0), normalize(d), dot(d, d) > 1e-12);
  let c0 = select(ca, cb, e > 0.5);
  let c = vec4f(c0.xy + (vec2f(-dir.y, dir.x) * side + dir * (e * 2.0 - 1.0)) * h * ax, c0.zw);
  let ll = length(d);
  out.lc = vec4f(select(-h / ca.w, ll + h / cb.w, e > 0.5), ll, 0.0, 0.0) * c.w;
  out.ld = vec4f(ca.w, cb.w, mix(dist.x, dist.y, ta), mix(dist.x, dist.y, tb)) * c.w;
  out.lw = c.w;`;
const LINES_SHADOW_GLSL = `float e = (gl_VertexID & 3) == 1 || (gl_VertexID & 3) == 2 ? 1.0 : 0.0;
  float side = (gl_VertexID & 3) >= 2 ? 1.0 : -1.0;
  vec4 wa = worldMat * vec4(a_pos, 1.0);
  vec4 wb = worldMat * vec4(a_posB, 1.0);
  float h = mix(${halfWorld(false, '(u_viewProj * wa)')}, ${halfWorld(false, '(u_viewProj * wb)')}, e);
  ${LIGHT_AXES_GLSL}
  vec4 la = L * wa;
  vec4 lb = L * wb;
  ${trim(false, 'la', 'lb', '1.0')}
  vec4 ca = mix(la, lb, ta);
  vec4 cb = mix(la, lb, tb);
  vec2 d = cb.xy / cb.w / ax - ca.xy / ca.w / ax;
  vec2 dir = dot(d, d) > 1e-12 ? normalize(d) : vec2(1.0, 0.0);
  vec4 c0 = e > 0.5 ? cb : ca;
  vec4 c = vec4(c0.xy + (vec2(-dir.y, dir.x) * side + dir * (e * 2.0 - 1.0)) * h * ax, c0.zw);
  float ll = length(d);
  v_lc = vec4(e > 0.5 ? ll + h / cb.w : -h / ca.w, ll, 0.0, 0.0) * c.w;
  v_ld = vec4(ca.w, cb.w, mix(a_dist.x, a_dist.y, ta), mix(a_dist.x, a_dist.y, tb)) * c.w;
  v_lw = c.w;`;

const LINE_INPUTS_WGSL = (colors: boolean): string =>
	`, @location(11) posB: vec3f, @location(12) uvB: vec2f${colors ? ', @location(13) colorB: vec4f' : ''}, @location(14) dist: vec2f${VI}`;
const LINE_INPUTS_GLSL = (colors: boolean): string =>
	`\nlayout(location = 11) in vec3 a_posB;\nlayout(location = 12) in vec2 a_uvB;${colors ? '\nlayout(location = 13) in vec4 a_colorB;' : ''}\nlayout(location = 14) in vec2 a_dist;`;
// The line's varyings: across and along it (see LINE_CAP_WGSL), its ends' clip w and distances, and w.
const LINE_VARYINGS_WGSL = '\n  @location(11) lc: vec4f,\n  @location(12) lw: f32,\n  @location(13) ld: vec4f,';
const LINE_VARYINGS_GLSL = '\nout vec4 v_lc;\nout float v_lw;\nout vec4 v_ld;';

// A shadow's dashes, along the segment in the light's view (its square ends draw whole).
const LINE_DASH_SHADOW_WGSL = `\n  let lq = in.lc / in.lw;${dash(true, 'lq.x', 'lq.y', 'in.ld / in.lw')}`;
const LINE_DASH_SHADOW_GLSL = `\n  vec4 lq = v_lc / v_lw;${dash(false, 'lq.x', 'lq.y', 'v_ld / v_lw')}`;

/** The vertex code of wide lines, for the main pass or a shadow caster. */
export const wideLineVertex: PrimitiveVertexCode = (wgsl, shadow, colors): PrimitiveShaderCode =>
	shadow
		? wgsl
			? { decl: LINE_INPUTS_WGSL(false), body: LINES_SHADOW_WGSL, varyings: LINE_VARYINGS_WGSL, fragment: LINE_DASH_SHADOW_WGSL }
			: { decl: SHADOW_UNIFORMS_GLSL + LINE_INPUTS_GLSL(false), body: LINES_SHADOW_GLSL, varyings: LINE_VARYINGS_GLSL, fragment: LINE_DASH_SHADOW_GLSL }
		: wgsl
			? { decl: LINE_INPUTS_WGSL(colors), body: LINES_WGSL(colors), varyings: LINE_VARYINGS_WGSL, fragment: LINE_CAP_WGSL }
			: { decl: GLSL_UNIFORMS + LINE_INPUTS_GLSL(colors), body: LINES_GLSL(colors), varyings: LINE_VARYINGS_GLSL, fragment: LINE_CAP_GLSL };

const _segments = new WeakMap<GeometryData, [GeometryData?, GeometryData?]>();

/**
 * The geometry wide and dashed lines draw from (made once, then kept): each segment's two ends one after the other,
 * as vertices of their own, with their distances along the line (the geometry's `lineDistances`, or its segments'
 * lengths summed in order). It carries the joints, weights and morph targets too, so the renderer deforms it as it
 * deforms any mesh, its output the segments as drawn. With `corners` (an instanced mesh), each segment is held once
 * per quad corner, 6 indices a quad; without, its indices are one quad's, drawn once a segment.
 */
export function segmentGeometry(geom: GeometryData, corners: boolean): GeometryData {
	let made = _segments.get(geom);
	if (!made) _segments.set(geom, (made = []));
	return (made[+corners] ??= segments(geom, corners));
}

function segments(geom: GeometryData, corners: boolean): GeometryData {
	const idx = geom.indices;
	const count = idx.length >> 1;
	const copies = corners ? 4 : 1;
	const P = geom.positions, given = geom.lineDistances;
	const order = new Uint32Array(count * copies * 2);
	const dist = new Float32Array(order.length);
	for (let i = 0, acc = 0; i < count; i++) {
		const a = idx[i * 2]!, b = idx[i * 2 + 1]!;
		const len = Math.hypot(P[b * 3]! - P[a * 3]!, P[b * 3 + 1]! - P[a * 3 + 1]!, P[b * 3 + 2]! - P[a * 3 + 2]!);
		const [da, db] = given ? [given[a]!, given[b]!] : [acc, acc + len];
		acc += len;
		for (let c = 0; c < copies; c++) {
			const o = (i * copies + c) * 2;
			(order[o] = a), (order[o + 1] = b), (dist[o] = da), (dist[o + 1] = db);
		}
	}
	return regather(geom, order, corners ? cornerIndices(count) : new Uint16Array([0, 1, 2, 0, 2, 3]), dist);
}
