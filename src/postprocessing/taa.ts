import { COPY } from './dual.ts';
import type { PostPass } from './index.ts';
import { hasFloat } from './objects.ts';
import { VELOCITY, velocityTexture } from './velocity.ts';
import { drawDepthQuad } from './view.ts';

/** The `i`th number, from 1, of the Halton sequence in base `b`. */
const halton = (i: number, b: number): number => {
	let f = 1, r = 0;
	for (; i > 0; i = Math.floor(i / b)) r += (f /= b) * (i % b);
	return r;
};

/** How far to draw a frame aside, in pixels. */
const jitter = (frame: number): [number, number] => [halton((frame % 8) + 1, 2) - 0.5, halton((frame % 8) + 1, 3) - 0.5];

/**
 * Temporal antialiasing: each frame is drawn a fraction of a pixel aside and blended into the ones before it, which
 * smooths edges, thin things and shimmering highlights once the picture has held still for a few frames. What moved is
 * followed, and what was hidden starts afresh. `blend` is the new frame's share (default 0.1). Put it first, but after
 * passes with grain it should smooth, such as `ssaoPass()`.
 */
export function taaPass(options: { readonly blend?: number } = {}): PostPass {
	const { blend = 0.1 } = options;
	return {
		name: 'taa',
		enabled: true,
		adjust(P, frame, width, height) {
			// A perspective projection divides by -z, so what it adds along z counts the other way.
			const [x, y] = jitter(frame), o = P[11] ? 8 : 12, by = P[11] ? -2 : 2;
			P[o] = P[o]! + (by * x) / width;
			P[o + 1] = P[o + 1]! + (by * y) / height;
		},
		execute(ctx) {
			const [x, y] = jitter(ctx.frame);
			const history = (i: number) => ctx.texture(`taa${i & 1}`, 1, hasFloat(ctx) ? 'rgba16float' : undefined);
			const old = history(ctx.frame), now = history(ctx.frame + 1);
			drawDepthQuad(ctx, {
				key: 'taa',
				inputs: [ctx.input, velocityTexture(ctx), old],
				output: now,
				params: [x / ctx.width, ((ctx.backend.kind === 'webgl2' ? 1 : -1) * y) / ctx.height, ctx.frame ? blend : 1],
				// Bright pixels count for less, or the brightest sample of an edge would hide the others.
				// The old color is held to the range of the new ones around it, so what no longer fits fades at once.
				// Brightness and hue apart: the reds, greens and blues between a dark gap and a bright rail would let any hue through.
				code: `${VELOCITY}float weight(vec3 c) {
  return 1.0 / max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1.0);
}
vec3 hue(vec3 c) {
  return vec3((c.r + c.b) * 0.25 + c.g * 0.5, (c.r - c.b) * 0.5, c.g * 0.5 - (c.r + c.b) * 0.25);
}
vec4 run(vec2 uv) {
  vec4 c = tex0(uv);
  vec3 lo = hue(c.rgb);
  vec3 hi = lo;
  vec2 near = uv;
  float z = viewZ(depthAt(uv));
  for (int i = 0; i < 9; i++) {
    vec2 q = uv + vec2(float(i % 3) - 1.0, float(i / 3) - 1.0) * params[4].xy;
    vec3 s = hue(tex0(q).rgb);
    lo = min(lo, s);
    hi = max(hi, s);
    float y = viewZ(depthAt(q));
    if (y > z) {
      z = y;
      near = q;
    }
  }
  vec2 h = uv - velocityAt(near) + params[0].xy;
  float k = params[0].z;
  if (h.x < 0.0 || h.x > 1.0 || h.y < 0.0 || h.y > 1.0) { k = 1.0; }
  vec3 e = clamp(hue(tex2(h).rgb), lo, hi);
  vec3 o = vec3(e.x - e.z + e.y, e.x + e.z, e.x - e.z - e.y);
  float a = k * weight(c.rgb);
  float b = (1.0 - k) * weight(o);
  return vec4((c.rgb * a + o * b) / (a + b), c.a);
}`,
			});
			ctx.drawQuad({ ...COPY, inputs: [now] });
		},
	};
}
