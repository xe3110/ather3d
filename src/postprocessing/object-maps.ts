// Materials' textures in the passes that draw meshes by themselves (./objects.ts): displacement maps for all of them, and
// color, roughness, metalness and normal maps for reflections. Loaded when a mesh with one is drawn.
import type { MaterialData, ResourceHandle, TextureData } from '../core/index.ts';
import type { packUVTransform, uploadedTexture } from '../renderer/index.ts';
import type { toWGSL } from '../shading/dual.ts';
import type { MaterialTextureSlot } from '../shading/index.ts';
import type { nameOf } from './dual.ts';
import type { ObjectExtra } from './objects.ts';

/** What the app already has, handed over so that this doesn't import it. */
export interface ObjectMapHelpers {
	readonly packUVTransform: typeof packUVTransform;
	readonly uploadedTexture: typeof uploadedTexture;
	readonly toWGSL: typeof toWGSL;
	readonly nameOf: typeof nameOf;
}

export function createObjectMaps(h: ObjectMapHelpers): (mat: MaterialData, surface: boolean) => ObjectExtra | undefined {
	/** The first of the `params` that hold its values. */
	const first = 12;
	/** `map<k>(uv)`, for the texture after the depth and `k` others. In vertex shaders, of its largest level. */
	const map = (wgsl: boolean, k: number, vertex = false): string => {
		const name = h.nameOf(wgsl, k + 1), at = first + k * 2, uv = `params[${at}].xy * uv.x + params[${at}].zw * uv.y + params[${at + 1}].xy`;
		return wgsl
			? `@group(1) @binding(${3 + k * 2}) var ${name}: texture_2d<f32>;
@group(1) @binding(${4 + k * 2}) var map${k}Sampler: sampler;
fn map${k}(uv: vec2f) -> vec4f { return textureSample${vertex ? 'Level' : ''}(${name}, map${k}Sampler, ${uv.replaceAll('params', 'mat.params')}${vertex ? ', 0.0' : ''}); }
`
			: `uniform highp sampler2D ${name};\nvec4 map${k}(vec2 uv) { return texture${vertex ? 'Lod' : ''}(${name}, ${uv}${vertex ? ', 0.0' : ''}); }\n`;
	};
	/** The shaders' changes, for `n` textures of which the last is the displacement map. */
	const patch = (n: number): ObjectExtra['patch'] => {
		const values = first + n * 2, say = (wgsl: boolean, code: string) => (wgsl ? h.toWGSL(code).replace(/dFd(.)/g, 'dpd$1') : code);
		const moved = (wgsl: boolean) =>
			map(wgsl, n - 1, true) + say(wgsl, `vec3 moved(vec3 p, vec3 n, vec2 uv) {\n  return p + normalize(n) * (map${n - 1}(uv).r * params[${values}].x + params[${values}].y);\n}\n`);
		// The normal map as the materials read it: tangents from how the position and the UV change over the screen.
		const surface = (wgsl: boolean) =>
			[0, 1, 2, 3].map((k) => map(wgsl, k)).join('') +
			say(wgsl, `vec4 surface(vec2 uv) {
  vec3 f = params[${values + 1}].rgb * map0(uv).rgb;
  return vec4(mix(vec3(0.04), f, params[${values + 1}].w * map2(uv).b), params[${values + 2}].x * map1(uv).g);
}
vec3 bent(vec3 n, vec3 at, vec2 uv) {
  vec3 m = map3(uv).xyz * 2.0 - 1.0;
  vec3 p = dFdx(at);
  vec3 q = dFdy(at);
  vec2 s = dFdx(uv);
  vec2 t = dFdy(uv);
  float d = s.x * t.y - s.y * t.x;
  vec3 x = (p * t.y - q * s.y) * sign(d);
  vec3 y = (q * s.x - p * t.x) * sign(d);
  x = x - n * dot(n, x);
  y = y - n * dot(n, y);
  x = x * m.x * params[${values}].z / sqrt(max(dot(x, x), 1e-30));
  y = y * m.y * params[${values}].w / sqrt(max(dot(y, y), 1e-30));
  return normalize(x - y + n * m.z);
}
`);
		const vertex = (t: string) => t.replace(/(vec4f?)\((\(?)pos\)?, 1/g, '$1(moved($2pos$2, nor, uv), 1').replaceAll('(pos(', '(pos)');
		const look = (t: string, at: string, uv: string) => t.replace('normalize(b.xyz)', `bent(normalize(b.xyz), ${at}, ${uv})`).replace('clamp(params[0]', 'clamp(MAPS');
		return (t, stage) => {
			if (stage === 'wgsl') {
				t = vertex(t).replace('@vertex', `${moved(true)}${n > 1 ? surface(true) + 'var<private> at: vec3f;\nvar<private> uvs: vec2f;\n' : ''}@vertex`).replace('nor: vec3f,', 'nor: vec3f, @location(2) uv: vec2f,');
				return n < 2 ? t : look(t, 'at', 'uvs').replace('clamp(mat.params[0]', 'clamp(surface(uvs)').replace('b: vec4f }', 'b: vec4f, @location(2) at: vec3f, @location(3) uv: vec2f }').replace(/(return Out\(.*)\);/, '$1, (obj.a * (inst * vec4f(moved(pos, nor, uv), 1.0))).xyz, uv);').replace('  return run(', '  at = in.at;\n  uvs = in.uv;\n  return run(');
			}
			if (stage === 'vertex')
				return vertex(t)
					.replace('void main() {', `layout(location = 2) in vec2 uv;\nuniform vec4 u_uvTransforms[${values + (n > 1 ? 3 : 1)}];\n#define params u_uvTransforms\n${moved(false)}${n > 1 ? 'out vec3 v_at;\nout vec2 v_uv;\n' : ''}void main() {${n > 1 ? '\n  v_uv = uv;\n  v_at = (u_modelMatrix * (inst * vec4(moved(pos, nor, uv), 1.0))).xyz;' : ''}`);
			return n < 2 ? t : look(t, 'v_at', 'v_uv').replace('clamp(MAPS', 'clamp(surface(v_uv)').replace('in vec4 v_a', `in vec3 v_at;\nin vec2 v_uv;\n${surface(false)}in vec4 v_a`);
		};
	};
	const whole = patch(5), displaced = patch(1);
	return (mat, surface) => {
		const params: number[] = [], textures: ReturnType<typeof uploadedTexture>[] = [];
		const add = (slot: MaterialTextureSlot, t: ResourceHandle<TextureData> | undefined): number => {
			// Those of other UV sets and cube textures count as not there.
			const xf = mat.textureTransforms?.[slot], g = t && !t.value.cube && !xf?.texCoord ? h.uploadedTexture(t.value) : undefined;
			const at = new Float32Array(8);
			h.packUVTransform(at, 0, xf ?? {});
			params.push(...at);
			textures.push(g);
			return g ? 1 : 0;
		};
		let n = 0;
		if (surface) {
			const mr = mat.metallicRoughnessTexture;
			add('baseColor', mat.baseColorTexture);
			add(mr ? 'mr' : 'roughness', mr ?? mat.roughnessTexture);
			add(mr ? 'mr' : 'metalness', mr ?? mat.metalnessTexture);
			n = add('normal', mat.normalMapType === 'object' ? undefined : mat.normalTexture) * (mat.normalScale ?? 1);
		}
		const d = add('displacement', mat.displacementTexture);
		params.push(d * (mat.displacementScale ?? 1), d * (mat.displacementBias ?? 0), n, n * (mat.normalSignY ?? 1));
		if (surface) params.push(...mat.baseColor.slice(0, 3), mat.metallic, mat.roughness, 0, 0, 0);
		return { key: surface ? ':maps' : ':displaced', params, textures: textures.map((t) => t ?? null), patch: surface ? whole : displaced };
	};
}
