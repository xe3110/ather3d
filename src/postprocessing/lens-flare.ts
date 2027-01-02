// Lens flares: what a bright light does inside a lens. A glow and rays around it, and ghosts on the line through the
// picture's middle, as much as is seen of the light.
import type { SceneNode } from '../core/index.ts';
import type { Vec3 } from '../math/index.ts';
import { COPY } from './dual.ts';
import type { PostPass } from './index.ts';
import { drawDepthQuad, viewOf } from './view.ts';

/** Its settings can be changed at any time. */
export interface LensFlarePass extends PostPass {
	/** A directional light (endlessly far away, whichever way it shines), another light, or any node. */
	light: SceneNode;
	/** How bright it is (default 1). */
	intensity: number;
	/** How large it is, as a share of the screen's height (default 0.1: how far the glow reaches, roughly). */
	size: number;
	/** Its color: by default the light's own. */
	color: Readonly<Vec3> | undefined;
}

/** How much of the light is seen: points around it, in front of which nothing is. */
const SEEN = `vec4 run(vec2 uv) {
  float n = 0.0;
  for (int i = 0; i < 16; i++) {
    float r = sqrt((float(i) + 0.5) / 16.0) * params[1].x;
    float a = float(i) * 2.3999632;
    vec2 q = params[0].xy + vec2(cos(a), sin(a)) * r * vec2(params[4].w * params[4].x, 1.0);
    float d = depthAt(q);
    bool on = q.x > 0.0 && q.y > 0.0 && q.x < 1.0 && q.y < 1.0;
    if (on && (sky(d) || -viewZ(d) > params[0].z)) { n += 0.0625; }
  }
  return vec4(n, n, n, 1.0);
}`;

const flare = (ghosts: number, rays: number): string => `vec3 tint(float k) {
  return 0.6 + 0.4 * cos(vec3(0.0, 2.1, 4.2) + k * 2.4);
}
vec4 run(vec2 uv) {
  vec4 c = tex0(uv);
  float seen = tex1(vec2(0.5, 0.5)).r * params[0].w;
  vec2 wide = vec2(params[4].z * params[4].y, 1.0);
  vec2 v = (uv - params[0].xy) * wide;
  float size = params[0].z;
  float d = length(v) / size;
  vec3 sum = vec3(exp(-d * d * 40.0) * 2.0 + 0.35 * exp(-d * 3.0));
${rays ? `  float a = acos(clamp(v.x / max(length(v), 0.000001), -1.0, 1.0));
  if (v.y < 0.0) { a = -a; }
  sum += (pow(abs(cos(a * ${(rays / 2).toFixed(1)} + 0.4)), 60.0) + 0.4 * pow(abs(cos(a * ${(rays * 1.5).toFixed(1)} + 1.7)), 30.0)) * exp(-d * 2.0) * (1.0 - exp(-d * 8.0));
` : ''}${ghosts ? `  vec3 off = vec3(d - 2.9, d - 3.0, d - 3.1) * 7.0;
  sum += exp(-off * off) * 0.08;
  for (int i = 0; i < ${ghosts}; i++) {
    float k = float(i);
    float h = fract(k * 0.618034 + 0.35);
    vec2 at = mix(params[0].xy, vec2(0.5, 0.5), 0.5 + 1.9 * (k + 0.5) / ${ghosts}.0);
    float r = length((uv - at) * wide) / (size * (0.15 + 0.75 * h * h));
    sum += tint(k) * ((1.0 - smoothstep(0.85, 1.0, r)) * (0.35 + 0.65 * r * r) * 0.25 * (1.1 - h));
  }
` : ''}  return vec4(c.rgb + sum * params[1].rgb * seen, c.a);
}`;

let made = 0;
/**
 * A flare around `light` while the camera sees it; what hides a part of it dims it. `ghosts` (default 6) and `rays` (default 6) say how many
 * of each it has; 0 leaves them out. Only what writes depth hides it. Put it before tone mapping, one pass for each light.
 */
export function lensFlarePass(options: { readonly light: SceneNode; readonly intensity?: number; readonly size?: number; readonly color?: Readonly<Vec3>; readonly ghosts?: number; readonly rays?: number }): LensFlarePass {
	const ghosts = Math.max(0, Math.round(options.ghosts ?? 6)), rays = Math.max(0, Math.round(options.rays ?? 6)), name = `flare:${made++}`;
	const pass: LensFlarePass = {
		name: 'lensFlare',
		enabled: true,
		light: options.light,
		intensity: options.intensity ?? 1,
		size: options.size ?? 0.1,
		color: options.color,
		execute(ctx) {
			const { view: V, viewProj: P, params } = viewOf(ctx), m = pass.light.worldMatrix, light = pass.light.attachment as { kind?: string; color?: Vec3; target?: Vec3; direction?: Vec3 } | null;
			let p = [m[12]!, m[13]!, m[14]!, 1];
			if (light?.kind === 'directional-light') {
				// Towards where its light comes from.
				const { direction: d, target: t = [0, 0, 0] } = light;
				p = d ? [0, 1, 2].map((k) => -(m[k]! * d[0] + m[4 + k]! * d[1] + m[8 + k]! * d[2])) : t.map((v, k) => p[k]! - v);
				// As the renderer has one that was left where it was made.
				if (!d && !light.target && Math.hypot(...p) < 1e-4) p = [5, 10, 5];
				p[3] = 0;
			}
			const [x, y, , w] = [0, 1, 2, 3].map((r) => P[r]! * p[0]! + P[4 + r]! * p[1]! + P[8 + r]! * p[2]! + P[12 + r]! * p[3]!) as [number, number, number, number];
			const at = [(x / w) * 0.5 + 0.5, (y / w) * params[11]! * 0.5 + 0.5];
			if (!(w > 1e-6) || at.some((v) => v < -0.1 || v > 1.1)) return ctx.drawQuad(COPY);
			const seen = ctx.texture(name, 1e-9), color = pass.color ?? light?.color ?? [1, 1, 1];
			// What is a little in front of a bulb may be its own glass.
			drawDepthQuad(ctx, { key: 'flare:seen', inputs: [], output: seen, params: [...at, p[3] ? -0.98 * (V[2]! * p[0]! + V[6]! * p[1]! + V[10]! * p[2]! + V[14]!) : 1e9, 0, Math.min(0.02, pass.size * 0.1)], code: SEEN });
			ctx.drawQuad({ key: `flare:${ghosts}:${rays}`, inputs: [ctx.input, seen], params: [...at, pass.size, pass.intensity, ...color], code: flare(ghosts, rays) });
		},
	};
	return pass;
}
