// Light in the air: haze that the scene's lights shine through, with their shadows as dark shafts.
import type { GPUTextureRef } from '../hal/index.ts';
import type { Vec3 } from '../math/index.ts';
import { effects, FRAME_LAYOUT, lightCode, type VSMShaders } from '../shading/index.ts';
import { toWGSL } from '../shading/dual.ts';
import type { PostPass } from './index.ts';
import { drawDepthQuad } from './view.ts';

/** Its settings can be changed at any time. */
export interface VolumetricPass extends PostPass {
	/** How much light a world unit of haze takes away and scatters: 0.02 (default) is a dusty room, 0.2 thick fog. */
	density: number;
	/** What it scatters of each color (default white, `[1, 1, 1]`); more than 1 makes the shafts brighter than they would be. */
	color: Readonly<Vec3>;
	/** Where the light goes: 0 everywhere alike, towards 1 mostly onwards, so that lights glow when looked at (default 0.5); below 0, back. */
	anisotropy: number;
	/** Above height `base` (default 0) the haze thins out, by this share a unit, roughly (default 0: it doesn't). */
	falloff: number;
	base: number;
	/** How far from the camera the haze reaches, in world units (default 100). */
	distance: number;
}

/** In the GLSL that WGSL shares, but for `LI`. `worldOf(v)`: a point of view space in the world. */
const HEAD = `vec3 worldOf(vec3 v) {
  vec3 r = u_cameraRight.xyz;
  vec3 u = u_cameraUp.xyz;
  return u_cameraPos + r * v.x + u * v.y + cross(r, u) * (v.z - u_lightTable.w);
}
vec3 lightAt(int i, vec3 p, vec3 ray, float g) {
  vec4 l = lightSample(LI(i), p);
  if (l.w < 0.00001) { return vec3(0.0); }
  float k = (1.0 - g * g) / (12.566371 * pow(1.0 + g * g - 2.0 * g * dot(l.xyz, ray), 1.5));
  return lightTexel(LI(i * 4 + 2)).rgb * (k * l.w * shadowFactor(LI(i), p, vec3(0.0)));
}
vec3 around() {
  return u_ambientColor + (u_groundColor + u_skyColor) * 0.5;
}
float lightsUpTo(float n) {
  return min(u_lightCount, n);
}
`;

const march = (steps: number, lights: number): string => `vec3 atDepth(vec2 uv, float z) {
  vec2 n = (uv * 2.0 - 1.0) * vec2(1.0, params[7].w) * viewW(z) - params[5].zw * z - params[6].zw;
  return vec3(n / params[5].xy, z);
}
vec4 run(vec2 uv) {
  float d = depthAt(uv);
  float end = params[1].w;
  if (!sky(d)) { end = min(end, -viewZ(d)); }
  vec3 eye = worldOf(atDepth(uv, 0.0));
  vec3 way = worldOf(atDepth(uv, -1.0)) - eye;
  float stretch = length(way);
  vec3 ray = way / stretch;
  float shift = fract(52.9829189 * fract(dot(floor(uv * params[2].xy), vec2(0.06711056, 0.00583715))));
  float count = lightsUpTo(${lights}.0);
  vec3 sum = vec3(0.0);
  float through = 1.0;
  for (int i = 0; i < ${steps}; i++) {
    float s = (float(i) + shift) / ${steps}.0;
    vec3 p = eye + way * (end * s * (1.0 + s) * 0.5);
    float thick = params[0].w * exp(-max(p.y - params[1].z, 0.0) * params[1].y);
    float kept = exp(-thick * stretch * end * (0.5 + s) / ${steps}.0);
    vec3 light = around();
    for (int j = 0; j < ${lights}; j++) {
      if (float(j) >= count) { break; }
      light += lightAt(j, p, ray, params[1].x);
    }
    sum += light * (through * (1.0 - kept));
    through = through * kept;
  }
  return vec4(sum * params[0].rgb, through);
}`;

/** Over the picture, smoothed with the pixels around that are about as far away. */
const LAY = `vec4 run(vec2 uv) {
  float z = viewZ(depthAt(uv));
  vec2 first = floor(uv * params[0].xy - 0.5) - 0.5;
  vec2 f = uv * params[0].xy - 1.0 - first;
  vec4 sum = vec4(0.0);
  float all = 0.0;
  for (int i = 0; i < 16; i++) {
    vec2 o = vec2(float(i & 3), float(i >> 2u));
    vec2 q = (first + o) / params[0].xy;
    vec2 t = 2.0 - abs(o - 1.0 - f);
    float w = (t.x * t.y + 0.001) / (1.0 + abs(viewZ(depthAt(q)) / z - 1.0) * 200.0);
    sum += tex1(q) * w;
    all += w;
  }
  vec4 c = tex0(uv);
  sum = sum / all;
  return vec4(c.rgb * sum.a + sum.rgb, c.a);
}`;

interface Internals {
	readonly shadowType: string;
	readonly _frameUniforms: Float32Array;
	readonly _shadowMap: GPUTextureRef;
	readonly _vsm: { readonly moments: GPUTextureRef; readonly shaders: VSMShaders } | null;
}

/**
 * Haze, dust or fog lit by the scene's directional, point and spot lights, whose shadows cut shafts into it. It is worked out at
 * `steps` places (default 32) along the view of each pixel, for the first `lights` lights (default 8), at `scale` times the
 * screen's size (default 0.5). Put it after passes that shade surfaces (ambient occlusion) and before depth of field, bloom and tone mapping.
 * Transparent things are in the haze of what is behind them.
 */
export function volumetricPass(options: Partial<Omit<VolumetricPass, keyof PostPass>> & { readonly steps?: number; readonly lights?: number; readonly scale?: number } = {}): VolumetricPass {
	const steps = Math.max(1, Math.round(options.steps ?? 32)), lights = Math.max(1, Math.round(options.lights ?? 8)), scale = options.scale ?? 0.5;
	const heads = new Map<string, { readonly wgsl: string; readonly glsl: string }>();
	let frame: Float32Array | undefined;
	const pass: VolumetricPass = {
		name: 'volumetric',
		enabled: true,
		density: options.density ?? 0.02,
		color: options.color ?? [1, 1, 1],
		anisotropy: options.anisotropy ?? 0.5,
		falloff: options.falloff ?? 0,
		base: options.base ?? 0,
		distance: options.distance ?? 100,
		execute(ctx) {
			const r = ctx.renderer as unknown as Internals, vsm = r.shadowType === 'vsm' ? r._vsm : null, cascades = effects.find((e) => e.cascades);
			const kind = `${vsm ? 'v' : ''}${cascades ? 'c' : ''}${effects.length ? 'x' : ''}`;
			let head = heads.get(kind);
			if (!head) {
				const code = (wgsl: boolean): string => {
					// One look at the map is enough in the air; cascades put their code before `main`.
					const lit = `${lightCode(wgsl, vsm?.shaders).replace(/(o[xy]) = -2; \1 <= last/g, '$1 = 0; $1 <= 1')}\nvoid main()`;
					return (cascades?.post?.(lit, wgsl, {} as never) ?? lit).replace('void main()', '');
				};
				heads.set(kind, (head = { wgsl: `${code(true)}fn LI(i: i32) -> u32 { return u32(i); }\n${toWGSL(HEAD).replace(/\bu_/g, 'frame.')}`, glsl: `${code(false)}#define LI(i) (i)\n${HEAD}` }));
			}
			(frame ??= new Float32Array(FRAME_LAYOUT.size)).set(r._frameUniforms);
			frame[FRAME_LAYOUT.shadowFilter] = 0;
			const air = ctx.texture(`volumetric:${scale}`, scale), { width, height } = air.descriptor;
			drawDepthQuad(ctx, {
				key: `volumetric:${steps}:${lights}:${kind}`,
				inputs: [],
				output: air,
				lit: { ...head, frame, shadowMap: vsm?.moments ?? r._shadowMap },
				params: [...pass.color, pass.density, Math.min(0.99, Math.max(-0.99, pass.anisotropy)), pass.falloff, pass.base, pass.distance, width, height],
				code: march(steps, lights),
			});
			drawDepthQuad(ctx, { key: 'volumetric:lay', inputs: [ctx.input, air], params: [width, height], code: LAY });
		},
	};
	return pass;
}
