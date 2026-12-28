import type { SceneNode } from '../core/index.ts';
import type { PostPass } from './index.ts';
import { drawObjects, meshesOf } from './objects.ts';

/** An outline pass. Change `nodes` to select others. */
export interface OutlinePass extends PostPass {
	nodes: readonly SceneNode[];
}

/**
 * Draws a line around `nodes` and what is below them, as editors mark what is selected: `width` pixels wide (default
 * 3), in `color` (default orange), and `hiddenColor` where they are behind something (default: `color`; `null`: none).
 * After `toneMapPass()` the colors are exactly those; before it they are tone-mapped with the scene.
 */
export function outlinePass(options: { readonly nodes?: readonly SceneNode[]; readonly color?: readonly [number, number, number]; readonly hiddenColor?: readonly [number, number, number] | null; readonly width?: number } = {}): OutlinePass {
	const { color = [1, 0.6, 0.1], width = 3 } = options;
	const hidden = options.hiddenColor === undefined ? color : options.hiddenColor;
	const pass: OutlinePass = {
		name: 'outline',
		enabled: true,
		nodes: options.nodes ?? [],
		execute(ctx) {
			const nodes = pass.nodes.flatMap((n) => meshesOf(n));
			// What the depth buffer holds nothing of there was cut away, by a clipping plane or an alpha cutoff, unless it is see-through.
			const draw = (key: string, over: boolean, code: string) =>
				drawObjects(ctx, nodes, ctx.texture('outline'), {
					key,
					varying: 'position',
					still: true,
					over,
					each: (n, m) => [n.worldMatrix, [ctx.renderer._effectiveAlphaMode(m.material.value) === 'blend' ? 0 : 1]],
					code: `vec4 run(vec4 a, vec4 b) {
  vec4 x = vec4(params[4].xy * 2.0 * a.w, 0.0, 0.0);
  vec4 y = vec4(x.x, -x.y, 0.0, 0.0);
  if (params[0].x > 0.5 && max(max(behind(a + x), behind(a - x)), max(behind(a + y), behind(a - y))) < -0.01) { discard; }
  ${code}, 0.0, 1.0);
}`,
				});
			draw('outline:all', false, 'return vec4(1.0, 0.0');
			draw('outline:seen', true, 'if (behind(a) > 0.01) { discard; }\n  return vec4(1.0, 1.0');
			ctx.drawQuad({
				key: 'outline',
				inputs: [ctx.input, ctx.texture('outline')],
				params: [...color, width, ...(hidden ?? [0, 0, 0]), hidden ? 1 : 0],
				code: `vec4 run(vec2 uv) {
  vec4 c = tex0(uv);
  float sum = 0.0;
  float seen = 0.0;
  for (int i = 0; i < 32; i++) {
    float a = float(i) * 0.3926991;
    float r = params[0].w;
    if (i > 15) { r = r * 0.5; }
    vec4 m = tex1(uv + vec2(cos(a), sin(a)) * r * params[4].xy);
    sum += m.x;
    seen = max(seen, m.y);
  }
  float k = clamp(sum * 0.25, 0.0, 1.0) * (1.0 - tex1(uv).x);
  return vec4(mix(c.rgb, mix(params[1].rgb, params[0].rgb, seen), k * max(seen, params[1].w)), c.a);
}`,
			});
		},
	};
	return pass;
}
