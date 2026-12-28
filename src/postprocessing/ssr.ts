import type { MeshAttachment, SceneNode } from '../core/index.ts';
import { createMat4, normalMatrixFromMat4 } from '../math/index.ts';
import { refracting } from '../renderer/index.ts';
import { extraMapCode } from '../shading/index.ts';
import { COPY } from './dual.ts';
import type { PostPass } from './index.ts';
import { drawObjects, hasFloat, meshesOf } from './objects.ts';
import type { environmentOn } from './ssr-environment.ts';
import { drawDepthQuad, viewOf } from './view.ts';

const normalMatrix = createMat4();
let around: typeof environmentOn | undefined;
let loading: Promise<void> | undefined;

/**
 * Screen-space reflections: smooth surfaces mirror what else is on screen, and what isn't stays as their material shows
 * it: the environment's reflection or a reflection probe's, which things on screen hide. `intensity` scales them (default 1),
 * `maxDistance` is how far a reflected ray goes, in world units (default 20), `thickness` how deep things count as
 * being (default 0.5), and surfaces rougher than `maxRoughness` (default 0.6) mirror nothing. `nodes` limits it to
 * those and what is below them. Materials' color, roughness, metalness
 * and normal maps count. It needs float render targets, and does nothing on devices without them. Put it before bloom and tone mapping.
 */
export function ssrPass(
	options: { readonly intensity?: number; readonly maxDistance?: number; readonly thickness?: number; readonly maxRoughness?: number; readonly steps?: number; readonly nodes?: readonly SceneNode[] } = {},
): PostPass {
	const { intensity = 1, maxDistance = 20, thickness = 0.5, maxRoughness = 0.6, steps = 40, nodes } = options;
	const n = Math.max(1, Math.round(steps));
	return {
		name: 'ssr',
		enabled: true,
		execute(ctx) {
			if (!hasFloat(ctx)) return ctx.drawQuad(COPY);
			const seen = (nodes ?? [ctx.scene.root]).flatMap((r) => meshesOf(r)).filter((n) => {
				const m = (n.attachment as MeshAttachment).material.value;
				return (m.roughness ?? 1) < maxRoughness || m.roughnessTexture || m.metallicRoughnessTexture;
			});
			const surfaces = ctx.texture('ssr', 1, 'rgba16float');
			drawObjects(ctx, seen, surfaces, {
				key: 'ssr:surfaces',
				varying: 'normal',
				each: (node, { material: { value: m } }) => [normalMatrixFromMat4(normalMatrix, node.worldMatrix), [...[0, 1, 2].map((i) => 0.04 + ((m.baseColor?.[i] ?? 1) - 0.04) * (m.metallic ?? 0)), m.roughness ?? 1]],
				surface: true,
				// `params[0]`: the reflection's color, and the roughness. They go out as whole numbers a half float holds exactly: 5 bits a value.
				code: `vec4 run(vec4 a, vec4 b) {
  vec3 n = normalize(b.xyz);
  vec4 s = floor(clamp(params[0], vec4(0.0), vec4(1.0)) * 31.0 + 0.5);
  if (abs(behind(a)) > 0.01) { discard; }
  n = n / (abs(n.x) + abs(n.y) + abs(n.z));
  vec2 e = n.xy;
  if (n.z < 0.0) { e = (1.0 - abs(n.yx)) * (step(vec2(0.0), n.xy) * 2.0 - 1.0); }
  return vec4(e, s.x + s.y * 32.0, 1.0 + s.z + s.w * 32.0);
}`,
			});
			// No environment shows before the code for it is there.
			if (extraMapCode()) loading ??= import('./ssr-environment.ts').then((m) => void (around = m.environmentOn), console.warn);
			const environment = around?.(ctx, seen, refracting());
			const v = viewOf(ctx).view;
			drawDepthQuad(ctx, {
				key: `ssr:${n}`,
				inputs: [ctx.input, surfaces, ...(environment ? [environment] : [])],
				params: [maxDistance, thickness, intensity, maxRoughness, v[0]!, v[1]!, v[2]!, 0, v[4]!, v[5]!, v[6]!, 0, v[8]!, v[9]!, v[10]!, 0],
				// A ray starts a pixel's size off its surface, so that it doesn't meet that.
				code: `vec4 run(vec2 uv) {
  vec4 c = tex0(uv);
  vec4 s = tex1(uv);
  if (s.w < 0.5) { return c; }
  vec3 n = vec3(s.xy, 1.0 - abs(s.x) - abs(s.y));
  float t = max(-n.z, 0.0);
  n = normalize(n - vec3((step(vec2(0.0), n.xy) * 2.0 - 1.0) * t, 0.0));
  n = params[1].xyz * n.x + params[2].xyz * n.y + params[3].xyz * n.z;
  float hi = floor(s.z / 32.0);
  float rough = floor((s.w - 1.0) / 32.0);
  vec3 f = vec3(s.z - hi * 32.0, hi, s.w - 1.0 - rough * 32.0) / 31.0;
  vec3 p = viewPos(uv);
  vec3 i = normalize(vec3(p.xy * -params[7].x, p.z));
  vec3 r = reflect(i, n);
  p += n * viewW(p.z) * 2.0 * params[4].y / params[5].y;
  float far = params[0].x;
  if (r.z > 0.0) { far = min(far, -0.98 * p.z / r.z); }
  float last = 0.0;
  float hit = -1.0;
  float shift = grain(uv);
  for (int k = 0; k < ${n}; k++) {
    float g = (float(k) + 0.2 + shift * 0.8) / ${n}.0;
    float at = far * g * g;
    vec3 q = p + r * at;
    vec2 w = toUV(q);
    if (w.x < 0.0 || w.x > 1.0 || w.y < 0.0 || w.y > 1.0) { break; }
    float d = viewZ(depthAt(w)) - q.z;
    if (d > 0.0 && d < params[0].y + (at - last) * abs(r.z)) {
      hit = at;
      break;
    }
    last = at;
  }
  if (hit < 0.0) { return c; }
  for (int k = 0; k < 6; k++) {
    float at = (last + hit) * 0.5;
    vec3 q = p + r * at;
    if (viewZ(depthAt(toUV(q))) > q.z) { hit = at; } else { last = at; }
  }
  vec3 q = p + r * hit;
  vec2 w = toUV(q);
  float d = depthAt(w);
  if (sky(d) || viewZ(d) - q.z > params[0].y) { return c; }
  vec2 e = smoothstep(vec2(0.0), vec2(0.08), w) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - w);
  f += (1.0 - f) * pow(1.0 - clamp(dot(-i, n), 0.0, 1.0), 5.0);
  float k = e.x * e.y * (1.0 - hit / params[0].x) * clamp(2.0 - 2.0 * rough / 31.0 / params[0].w, 0.0, 1.0);
  f *= params[0].z * k;
  f = clamp(f, vec3(0.0), vec3(1.0));
${environment ? '  c = vec4(max(c.rgb - tex2(uv).rgb * min(params[0].z, 1.0) * k, vec3(0.0)), c.a);\n' : ''}  return vec4(c.rgb * (1.0 - f) + tex0(w).rgb * f, c.a);
}`,
			});
		},
	};
}
