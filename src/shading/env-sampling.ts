// Environment-map sampling (sampleEnv, envDiffuse, envBRDF). Only ./extra-maps.ts imports it, so it is part of the
// on-demand extra-map chunk; sky and cube background shaders reach it through that code (`ExtraMapCode.envWGSL`).
import type { MaterialTextureSlot } from './index.ts';

// Equirectangular maps: lat-long lookup, roughness 0..1 across the whole mip chain, diffuse from the roughest level.
// Cube maps (from prefilterEnvironment): roughness 0..1 across all levels but the last 4, whose first (8×8) holds irradiance.
export function envHelpersWGSL(t: MaterialTextureSlot, withBRDF: boolean, cube: boolean): string {
	const maxMip = `f32(max(textureNumLevels(${t}Tex), 1u) - 1u)`;
	return `${
		cube
			? `fn envDir(dir: vec3f) -> vec3f {
  let d = normalize(dir);
  let c = cos(mat.u_envMapRotation);
  let s = sin(mat.u_envMapRotation);
  return vec3f(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
}
fn sampleEnv(dir: vec3f, rough: f32) -> vec3f {
  return textureSampleLevel(${t}Tex, ${t}Sampler, envDir(dir), clamp(rough, 0.0, 1.0) * max(${maxMip} - 4.0, 0.0)).rgb;
}
fn envDiffuse(n: vec3f) -> vec3f {
  return textureSampleLevel(${t}Tex, ${t}Sampler, envDir(n), max(${maxMip} - 3.0, 0.0)).rgb;
}`
			: `fn sampleEnv(dir: vec3f, rough: f32) -> vec3f {
  let d = normalize(dir);
  let u = fract((atan2(d.z, d.x) + mat.u_envMapRotation) * 0.15915494 + 0.5);
  let v = acos(clamp(d.y, -1.0, 1.0)) * 0.31830989;
  return textureSampleLevel(${t}Tex, ${t}Sampler, vec2f(u, v), clamp(rough, 0.0, 1.0) * ${maxMip}).rgb;
}
fn envDiffuse(n: vec3f) -> vec3f {
  return sampleEnv(n, 1.0);
}`
	}${
		withBRDF
			? `\nfn envBRDF(F0: vec3f, rough: f32, ndv: f32) -> vec3f {
  let r = rough * vec4f(-1.0, -0.0275, -0.572, 0.022) + vec4f(1.0, 0.0425, 1.04, -0.04);
  let a004 = min(r.x * r.x, exp2(-9.28 * ndv)) * r.x + r.y;
  let ab = vec2f(-1.04, 1.04) * a004 + r.zw;
  return F0 * ab.x + vec3f(ab.y);
}`
			: ''
	}`;
}

export function envHelpersGLSL(t: MaterialTextureSlot, withBRDF: boolean, cube: boolean): string {
	return `${
		cube
			? `vec3 envDir(vec3 dir) {
  vec3 d = normalize(dir);
  float c = cos(u_envMapRotation);
  float s = sin(u_envMapRotation);
  return vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
}
float envMaxMip() {
  return floor(log2(float(max(textureSize(u_${t}Tex, 0).x, 1))));
}
vec3 sampleEnv(vec3 dir, float rough) {
  return textureLod(u_${t}Tex, envDir(dir), clamp(rough, 0.0, 1.0) * max(envMaxMip() - 4.0, 0.0)).rgb;
}
vec3 envDiffuse(vec3 n) {
  return textureLod(u_${t}Tex, envDir(n), max(envMaxMip() - 3.0, 0.0)).rgb;
}`
			: `vec3 sampleEnv(vec3 dir, float rough) {
  vec3 d = normalize(dir);
  float u = fract((atan(d.z, d.x) + u_envMapRotation) * 0.15915494 + 0.5);
  float v = acos(clamp(d.y, -1.0, 1.0)) * 0.31830989;
  ivec2 ts = textureSize(u_${t}Tex, 0);
  float maxMip = floor(log2(float(max(max(ts.x, ts.y), 1))));
  return textureLod(u_${t}Tex, vec2(u, v), clamp(rough, 0.0, 1.0) * maxMip).rgb;
}
vec3 envDiffuse(vec3 n) {
  return sampleEnv(n, 1.0);
}`
	}${
		withBRDF
			? `\nvec3 envBRDF(vec3 F0, float rough, float ndv) {
  vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a004 = min(r.x * r.x, exp2(-9.28 * ndv)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
  return F0 * ab.x + vec3(ab.y);
}`
			: ''
	}`;
}
