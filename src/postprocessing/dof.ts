import type { PostPass } from './index.ts';
import { drawDepthQuad } from './view.ts';

/** A depth-of-field pass. Its settings can be changed at any time, to follow what the camera looks at. */
export interface DepthOfFieldPass extends PostPass {
	/** Distance from the camera to what is sharp, in world units. */
	focus: number;
	/** How far something endlessly far away blurs, as a share of the screen's height. */
	aperture: number;
	/** The most anything blurs, as a share of the screen's height. */
	maxBlur: number;
}

/**
 * Depth of field: only what is `focus` units away is sharp (default 5), and the rest blurs as it does through a lens,
 * more with a wider `aperture` (default 0.02), up to `maxBlur` (default 0.03). `samples` is its quality (default 64). Put it before bloom and tone mapping.
 */
export function depthOfFieldPass(options: { readonly focus?: number; readonly aperture?: number; readonly maxBlur?: number; readonly samples?: number } = {}): DepthOfFieldPass {
	const n = Math.max(1, Math.round(options.samples ?? 64));
	const pass: DepthOfFieldPass = {
		name: 'depthOfField',
		enabled: true,
		focus: options.focus ?? 5,
		aperture: options.aperture ?? 0.02,
		maxBlur: options.maxBlur ?? 0.03,
		execute(ctx) {
			drawDepthQuad(ctx, {
				key: `dof:${n}`,
				params: [pass.focus, pass.aperture * ctx.height, pass.maxBlur * ctx.height],
				// Points spread evenly along the radius, so that small blurs get enough of them, each weighed by its ring's area.
				// Every point of the disc counts as far as its own blur reaches here, so what is sharp doesn't smear.
				code: `float blurOf(float z) {
  return min(abs(z - params[0].x) / max(z, 0.0001) * params[0].y, params[0].z);
}
vec4 run(vec2 uv) {
  vec4 c = tex0(uv);
  float z = -viewZ(depthAt(uv));
  float own = blurOf(z);
  vec3 sum = c.rgb * 0.25;
  float all = 0.25;
  float turn = grain(uv) * 6.2831853;
  for (int i = 0; i < ${n}; i++) {
    float r = (float(i) + 0.5) / ${n}.0 * params[0].z;
    float w = r * params[0].z / ${(n / 2).toFixed(1)};
    float a = turn + float(i) * 2.3999632;
    vec2 q = uv + vec2(cos(a), sin(a)) * r * params[4].xy;
    float y = -viewZ(depthAt(q));
    float b = blurOf(y);
    if (y > z) { b = min(b, own * 2.0); }
    sum += mix(sum / all, tex0(q).rgb, smoothstep(r - 1.0, r + 1.0, b)) * w;
    all += w;
  }
  return vec4(sum / all, c.a);
}`,
			});
		},
	};
	return pass;
}
