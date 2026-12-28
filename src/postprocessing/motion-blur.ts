import type { PostPass } from './index.ts';
import { VELOCITY, velocityTexture } from './velocity.ts';
import { drawDepthQuad } from './view.ts';

/**
 * Motion blur, from how the camera and the meshes moved since the last frame. `shutter` is the share of a frame's time
 * the picture is exposed for (default 0.5: a film camera's), `samples` its quality (default 16) and `maxBlur` the
 * longest streak, as a share of the screen's height (default 0.1). Put it before bloom and tone mapping.
 */
export function motionBlurPass(options: { readonly shutter?: number; readonly samples?: number; readonly maxBlur?: number } = {}): PostPass {
	const { shutter = 0.5, samples = 16, maxBlur = 0.1 } = options;
	const n = Math.max(2, Math.round(samples));
	return {
		name: 'motionBlur',
		enabled: true,
		execute(ctx) {
			drawDepthQuad(ctx, {
				key: `motionBlur:${n}`,
				inputs: [ctx.input, velocityTexture(ctx)],
				params: [shutter, maxBlur * ctx.height],
				code: `${VELOCITY}vec4 run(vec2 uv) {
  vec4 c = tex0(uv);
  vec2 v = velocityAt(uv) * params[0].x;
  float l = length(v * params[4].zw);
  if (l < 0.5) { return c; }
  v *= min(1.0, params[0].y / l);
  vec3 sum = vec3(0.0);
  float shift = grain(uv);
  for (int i = 0; i < ${n}; i++) {
    sum += tex0(uv + v * ((float(i) + shift) / ${n}.0 - 0.5)).rgb;
  }
  return vec4(sum / ${n}.0, c.a);
}`,
			});
		},
	};
}
