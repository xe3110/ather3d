import type { PostPass } from './index.ts';

/**
 * Subpixel morphological antialiasing: finds the steps along edges and blends them into the slanted lines they stand
 * for. Sharper than `fxaaPass()`, which also softens textures. `threshold` is the least contrast that counts as an edge
 * (default 0.05). Put it after `toneMapPass()`. The lines' coverage is computed rather than looked up, so it needs none
 * of the original's textures; near 45°, where every step is a pixel long, it smooths less than at other angles.
 */
export function smaaPass(options: { readonly threshold?: number } = {}): PostPass {
	const { threshold = 0.05 } = options;
	return {
		name: 'smaa',
		enabled: true,
		execute(ctx) {
			const edges = ctx.texture('smaaEdges'), weights = ctx.texture('smaaWeights');
			ctx.drawQuad({
				key: 'smaa:edges',
				output: edges,
				params: [threshold],
				code: `vec3 at(vec2 uv) {
  return min(tex0(uv).rgb, vec3(1.0));
}
float diff(vec3 a, vec3 b) {
  vec3 d = abs(a - b);
  return max(d.x, max(d.y, d.z));
}
vec4 run(vec2 uv) {
  vec2 x = vec2(params[4].x, 0.0);
  vec2 y = vec2(0.0, params[4].y);
  vec3 c = at(uv);
  vec3 l = at(uv - x);
  vec3 t = at(uv - y);
  vec2 e = vec2(diff(c, l), diff(c, t));
  float m = max(max(e.x, e.y), max(diff(c, at(uv + x)), diff(c, at(uv + y))));
  m = max(m, max(diff(l, at(uv - x * 2.0)), diff(t, at(uv - y * 2.0))));
  return vec4(step(vec2(max(params[0].x, m * 0.5)), e), 0.0, 1.0);
}`,
			});
			ctx.drawQuad({
				key: 'smaa:weights',
				inputs: [edges],
				output: weights,
				// `along` runs along an edge and `over` across it, to the pixel on its other side. At each end, a crossing
				// edge on this side or the other says which way the line goes on; it crosses the middle halfway.
				code: `vec2 edge(vec2 uv, float turn) {
  vec2 e = tex0(uv).xy;
  if (turn > 0.5) { e = e.yx; }
  return e;
}
vec2 reach(vec2 uv, vec2 along, vec2 over, float turn, float side) {
  float n = 0.0;
  float h = 0.0;
  for (int i = 0; i < 24; i++) {
    vec2 q = uv + along * (n * (side * 2.0 - 1.0) + side);
    h = (edge(q, turn).x - edge(q + over, turn).x) * 0.5;
    if (h != 0.0 || edge(uv + along * (n + 1.0) * (side * 2.0 - 1.0), turn).y < 0.5) { break; }
    n += 1.0;
  }
  return vec2(n, h);
}
float area(vec2 e, float l) {
  float x = min(e.x, l * 0.5);
  float y = min(e.x + 1.0, l * 0.5);
  return e.y * (y - x) * (1.0 - (x + y) / l);
}
vec2 cover(vec2 uv, vec2 along, vec2 over, float turn) {
  if (edge(uv, turn).y < 0.5) { return vec2(0.0); }
  vec2 a = reach(uv, along, over, turn, 0.0);
  vec2 b = reach(uv, along, over, turn, 1.0);
  float l = a.x + b.x + 1.0;
  vec2 s = vec2(area(a, l), area(b, l));
  vec2 p = max(s, vec2(0.0));
  vec2 n = max(-s, vec2(0.0));
  return vec2(p.x + p.y, n.x + n.y);
}
vec4 run(vec2 uv) {
  vec2 x = vec2(params[4].x, 0.0);
  vec2 y = vec2(0.0, params[4].y);
  return vec4(cover(uv, x, -y, 0.0), cover(uv, y, -x, 1.0));
}`,
			});
			ctx.drawQuad({
				key: 'smaa:blend',
				inputs: [ctx.input, weights],
				code: `vec4 run(vec2 uv) {
  vec2 x = vec2(params[4].x, 0.0);
  vec2 y = vec2(0.0, params[4].y);
  vec4 w = tex1(uv);
  vec4 a = vec4(w.x, tex1(uv + y).y, w.z, tex1(uv + x).w);
  vec2 d = x;
  vec2 k = a.zw;
  if (max(a.x, a.y) > max(a.z, a.w)) {
    d = y;
    k = a.xy;
  }
  vec4 c = tex0(uv);
  if (k.x + k.y == 0.0) { return c; }
  return c * (1.0 - k.x - k.y) + tex0(uv - d) * k.x + tex0(uv + d) * k.y;
}`,
			});
		},
	};
}
