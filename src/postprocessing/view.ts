// What the passes that read depth share: the camera, now and a frame ago, and shader code to go from depth to positions
// (see ./dual.ts for its language).
import type { CameraAttachment } from '../core/index.ts';
import { createMat4, invertMat4, multiplyMat4, type Mat4 } from '../math/index.ts';
import { nameOf } from './dual.ts';
import type { FullscreenQuadSpec, PostPassContext } from './index.ts';

export interface View {
	frame: number;
	/** World space to the camera's. */
	readonly view: Mat4;
	/** World to clip space, now and a frame ago, without jitter. */
	readonly viewProj: Mat4;
	readonly prevViewProj: Mat4;
	/**
	 * `params[5]` to `[11]`: the projection's `[P0, P5, P8, P9]`, `[P10, P14, P12, P13]` and `[P11, 0, the depth where
	 * nothing is, 1 or -1 as uv's y runs up or down]`, and the matrix from view space to the last frame's clip space.
	 */
	readonly params: Float32Array;
}
const views = new WeakMap<object, View>();

/** The camera of the frame `ctx` draws. */
export function viewOf(ctx: PostPassContext): View {
	let v = views.get(ctx.owner);
	if (!v) views.set(ctx.owner, (v = { frame: -1, view: createMat4(), viewProj: createMat4(), prevViewProj: createMat4(), params: new Float32Array(28) }));
	if (v.frame !== ctx.frame || !ctx.frame) {
		const { camera, frame, renderer: { _proj: P, backend } } = ctx, gl = backend.kind === 'webgl2';
		v.prevViewProj.set(v.viewProj);
		invertMat4(v.view, camera.worldMatrix);
		multiplyMat4(v.viewProj, ctx.projection, v.view);
		if (!frame || frame !== v.frame + 1) v.prevViewProj.set(v.viewProj);
		v.frame = frame;
		v.params.set([P[0]!, P[5]!, P[8]!, P[9]!, P[10]!, P[14]!, P[12]!, P[13]!, P[11]!, 0, (camera.attachment as CameraAttachment).reverseZ && !gl ? 0 : 1, gl ? 1 : -1]);
		multiplyMat4(v.params.subarray(12) as Mat4, v.prevViewProj, camera.worldMatrix);
	}
	return v;
}

/** `depthAt(uv)` for the texture after `n` others: the depth there, 0 to 1 as the projection gives it. */
export const depthDeclaration = (wgsl: boolean, n: number, name: string): string =>
	wgsl
		? `@group(1) @binding(${1 + n * 2}) var ${name}: texture_2d<f32>;
@group(1) @binding(${2 + n * 2}) var depthSampler: sampler;
fn depthAt(uv: vec2f) -> f32 {
  _ = depthSampler;
  return textureLoad(${name}, vec2i(clamp(uv, vec2f(0.0), vec2f(0.99999)) * mat.params[4].zw), 0).r;
}`
		: `uniform highp sampler2D ${name};
float depthAt(vec2 uv) { return texelFetch(${name}, ivec2(clamp(uv, 0.0, 0.99999) * params[4].zw), 0).r * 2.0 - 1.0; }`;

/**
 * `ctx.drawQuad()` for `code` that reads the scene's depth, as it must: with `depthAt(uv)` as it is stored, `viewZ(d)`
 * and `viewPos(uv)` in view space, and `toUV(p)` back to the screen.
 */
export function drawDepthQuad(ctx: PostPassContext, spec: FullscreenQuadSpec): void {
	const inputs = spec.inputs ?? [ctx.input], n = inputs.length;
	ctx.drawQuad({
		...spec,
		inputs,
		code: VIEW + spec.code,
		bound: [ctx.depth],
		view: viewOf(ctx).params,
		wgslHelpers: depthDeclaration(true, n, nameOf(true, n)),
		glslHelpers: depthDeclaration(false, n, nameOf(false, n)),
	});
}

/**
 * View space from the depth buffer. `viewPos(uv)`, of the pixel `uv` is in, and back: `toUV(p)`. `viewZ(d)` is a depth's view z (negative in
 * front of the camera), `sky(d)` whether nothing was drawn there, and `grain(uv)` noise from 0 to 1 a pixel.
 */
export const VIEW = `float viewZ(float d) {
  return (d * (1.0 + params[7].x) - params[6].y) / (params[6].x - d * params[7].x);
}
bool sky(float d) {
  return d == params[7].z;
}
float viewW(float z) {
  return params[7].x * z + 1.0 + params[7].x;
}
vec3 viewPos(vec2 uv) {
  vec2 q = (floor(uv * params[4].zw) + 0.5) * params[4].xy;
  float z = viewZ(depthAt(q));
  vec2 n = (q * 2.0 - 1.0) * vec2(1.0, params[7].w) * viewW(z) - params[5].zw * z - params[6].zw;
  return vec3(n / params[5].xy, z);
}
vec2 ndcUV(vec2 n) {
  return n * vec2(0.5, 0.5 * params[7].w) + 0.5;
}
vec2 toUV(vec3 p) {
  return ndcUV((p.xy * params[5].xy + params[5].zw * p.z + params[6].zw) / viewW(p.z));
}
float grain(vec2 uv) {
  return fract(52.9829189 * fract(dot(floor(uv * params[4].zw), vec2(0.06711056, 0.00583715))));
}
`;

/** `viewNormal(uv, p)`: the surface's normal at `p = viewPos(uv)`, from the nearer neighbor on each axis. */
export const NORMAL = `vec3 viewNormal(vec2 uv, vec3 p) {
  vec2 x = vec2(params[4].x, 0.0);
  vec2 y = vec2(0.0, params[4].y);
  vec3 r = viewPos(uv + x) - p;
  vec3 l = p - viewPos(uv - x);
  vec3 u = viewPos(uv + y) - p;
  vec3 d = p - viewPos(uv - y);
  if (abs(l.z) < abs(r.z)) { r = l; }
  if (abs(d.z) < abs(u.z)) { u = d; }
  vec3 n = normalize(cross(r, u));
  if (dot(n, vec3(p.xy * -params[7].x, p.z)) > 0.0) { n = -n; }
  return n;
}
`;
