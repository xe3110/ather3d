import type { PostPass } from './index.ts';
import { NORMAL, drawDepthQuad } from './view.ts';

/** Blurs along `params[1].xy`, weighing out what lies at another depth. */
const BLUR = `float blurred(vec2 uv) {
  float z = viewZ(depthAt(uv));
  float sum = 0.0;
  float all = 0.0;
  for (int i = -4; i <= 4; i++) {
    vec2 q = uv + params[1].xy * params[4].xy * float(i);
    float w = exp(-float(i * i) * 0.1 - abs(viewZ(depthAt(q)) - z) * 8.0 / params[0].x);
    sum += tex0(q).x * w;
    all += w;
  }
  return sum / all;
}
`;

/**
 * Ambient occlusion: darkens creases, corners and where things stand on one another. `radius` is how far it looks, in
 * world units (default 0.5), `intensity` how dark it gets (default 1), `samples` its quality (default 16) and
 * `resolution` the share of the screen's size it is worked out at (default 0.5). Put it before bloom and tone mapping.
 */
export function ssaoPass(options: { readonly radius?: number; readonly intensity?: number; readonly samples?: number; readonly resolution?: number } = {}): PostPass {
	const { radius = 0.5, intensity = 1, samples = 16, resolution = 0.5 } = options;
	const n = Math.max(1, Math.round(samples));
	const step = 1 / resolution;
	return {
		name: 'ssao',
		enabled: true,
		execute(ctx) {
			const raw = ctx.texture('ssaoRaw', resolution), soft = ctx.texture('ssaoSoft', resolution);
			drawDepthQuad(ctx, {
				key: `ssao:${n}`,
				inputs: [],
				output: raw,
				params: [radius],
				// `o` is a pixel's center: at half size, `uv` is the corner of four.
				// The estimator of McGuire et al. (2012), over a spiral of points around the pixel.
				code: `${NORMAL}vec4 run(vec2 uv) {
  vec2 o = (floor(uv * params[4].zw - 0.25) + 0.5) * params[4].xy;
  if (sky(depthAt(o))) { return vec4(1.0); }
  vec3 p = viewPos(o);
  vec3 n = viewNormal(o, p);
  float r = params[0].x;
  float s = 0.5 * r * abs(params[5].y) / viewW(p.z);
  float turn = grain(o) * 6.2831853;
  float sum = 0.0;
  for (int i = 0; i < ${n}; i++) {
    float k = (float(i) + 0.5) / ${n}.0;
    float a = turn + float(i) * 2.3999632;
    vec3 v = (viewPos(o + vec2(cos(a) * params[4].x * params[4].w, sin(a)) * s * k) - p) / r;
    float d = dot(v, v);
    float f = max(1.0 - d, 0.0);
    sum += f * f * f * max(dot(v, n) - 0.02, 0.0) / (d + 0.01);
  }
  return vec4(vec3(max(1.0 - sum * ${(5 / n).toFixed(6)}, 0.0)), 1.0);
}`,
			});
			drawDepthQuad(ctx, { key: 'ssao:blur', inputs: [raw], output: soft, params: [radius, 0, 0, 0, step, 0], code: `${BLUR}vec4 run(vec2 uv) {\n  return vec4(vec3(blurred(uv)), 1.0);\n}` });
			drawDepthQuad(ctx, {
				key: 'ssao:apply',
				inputs: [soft, ctx.input],
				params: [radius, intensity, 0, 0, 0, step],
				code: `${BLUR}vec4 run(vec2 uv) {
  vec4 c = tex1(uv);
  if (sky(depthAt(uv))) { return c; }
  return vec4(c.rgb * pow(blurred(uv), params[0].y), c.a);
}`,
			});
		},
	};
}
