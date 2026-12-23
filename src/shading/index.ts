export type ShaderDataType = 'f32' | 'i32' | 'u32' | 'bool' | 'vec2f' | 'vec3f' | 'vec4f' | 'mat4x4f';

export type ShaderNode<T extends ShaderDataType> =
	| { readonly op: 'const'; readonly type: T; readonly value: readonly number[] }
	| { readonly op: 'uniform'; readonly type: T; readonly name: string; readonly defaultValue: readonly number[] }
	| { readonly op: 'add' | 'sub' | 'mul'; readonly type: T; readonly left: ShaderNode<T>; readonly right: ShaderNode<T> }
	| { readonly op: 'clamp'; readonly type: T; readonly value: ShaderNode<T>; readonly min: number; readonly max: number };

export function f32(value: number): ShaderNode<'f32'> {
	return { op: 'const', type: 'f32', value: [value] };
}

export function vec3f(x: number, y: number, z: number): ShaderNode<'vec3f'> {
	return { op: 'const', type: 'vec3f', value: [x, y, z] };
}

export function vec4f(x: number, y: number, z: number, w: number): ShaderNode<'vec4f'> {
	return { op: 'const', type: 'vec4f', value: [x, y, z, w] };
}

export function uniform<T extends ShaderDataType>(
	name: string,
	type: T,
	defaultValue: readonly number[],
): ShaderNode<T> {
	return { op: 'uniform', type, name, defaultValue };
}

export function add<T extends ShaderDataType>(left: ShaderNode<T>, right: ShaderNode<T>): ShaderNode<T> {
	return { op: 'add', type: left.type, left, right };
}

export function mul<T extends ShaderDataType>(left: ShaderNode<T>, right: ShaderNode<T>): ShaderNode<T> {
	return { op: 'mul', type: left.type, left, right };
}

export function clamp<T extends ShaderDataType>(value: ShaderNode<T>, min: number, max: number): ShaderNode<T> {
	return { op: 'clamp', type: value.type, value, min, max };
}

export interface MaterialGraph {
	readonly label: string;
	readonly baseColor: ShaderNode<'vec4f'>;
	readonly metallic: ShaderNode<'f32'>;
	readonly roughness: ShaderNode<'f32'>;
	readonly receiveShadows: boolean;
	readonly hasBaseColorTexture?: boolean;
	readonly hasMetallicRoughnessTexture?: boolean;
	readonly alphaMode?: 'opaque' | 'mask' | 'blend';
	readonly emissiveFactor?: readonly [number, number, number];
}

export interface StandardPBROptions {
	readonly label?: string;
	readonly baseColor?: readonly [number, number, number, number];
	readonly metallic?: number;
	readonly roughness?: number;
	readonly receiveShadows?: boolean;
	readonly hasBaseColorTexture?: boolean;
	readonly hasMetallicRoughnessTexture?: boolean;
	readonly alphaMode?: 'opaque' | 'mask' | 'blend';
	readonly emissiveFactor?: readonly [number, number, number];
}

export function createStandardPBRMaterial(options: StandardPBROptions = {}): MaterialGraph {
	return {
		label: options.label ?? 'StandardPBR',
		baseColor: uniform('u_baseColor', 'vec4f', options.baseColor ?? [1, 1, 1, 1]),
		metallic: clamp(uniform('u_metallic', 'f32', [options.metallic ?? 0.2]), 0, 1),
		roughness: clamp(uniform('u_roughness', 'f32', [options.roughness ?? 0.45]), 0.04, 1),
		receiveShadows: options.receiveShadows ?? true,
		...(options.hasBaseColorTexture !== undefined ? { hasBaseColorTexture: options.hasBaseColorTexture } : {}),
		...(options.hasMetallicRoughnessTexture !== undefined ? { hasMetallicRoughnessTexture: options.hasMetallicRoughnessTexture } : {}),
		...(options.alphaMode !== undefined ? { alphaMode: options.alphaMode } : {}),
		...(options.emissiveFactor !== undefined ? { emissiveFactor: options.emissiveFactor } : {}),
	};
}

function collectUniforms(node: ShaderNode<ShaderDataType>, out: Map<string, ShaderDataType>): void {
	switch (node.op) {
		case 'uniform':
			out.set(node.name, node.type);
			break;
		case 'add':
		case 'sub':
		case 'mul':
			collectUniforms(node.left, out);
			collectUniforms(node.right, out);
			break;
		case 'clamp':
			collectUniforms(node.value, out);
			break;
		case 'const':
			break;
	}
}

function emitExpr(node: ShaderNode<ShaderDataType>, target: 'wgsl' | 'glsl'): string {
	switch (node.op) {
		case 'const':
			if (node.type === 'f32') return node.value[0]!.toFixed(5);
			const prefix =
				target === 'wgsl'
					? node.type
					: node.type === 'vec2f'
						? 'vec2'
						: node.type === 'vec3f'
							? 'vec3'
							: 'vec4';
			return `${prefix}(${node.value.map((v) => v.toFixed(5)).join(', ')})`;
		case 'uniform':
			return target === 'wgsl' ? `mat.${node.name}` : node.name;
		case 'add':
			return `(${emitExpr(node.left, target)} + ${emitExpr(node.right, target)})`;
		case 'sub':
			return `(${emitExpr(node.left, target)} - ${emitExpr(node.right, target)})`;
		case 'mul':
			return `(${emitExpr(node.left, target)} * ${emitExpr(node.right, target)})`;
		case 'clamp':
			return `clamp(${emitExpr(node.value, target)}, ${node.min.toFixed(5)}, ${node.max.toFixed(5)})`;
	}
}

function glslType(type: ShaderDataType): string {
	switch (type) {
		case 'f32': return 'float';
		case 'i32': return 'int';
		case 'u32': return 'uint';
		case 'bool': return 'bool';
		case 'vec2f': return 'vec2';
		case 'vec3f': return 'vec3';
		case 'vec4f': return 'vec4';
		case 'mat4x4f': return 'mat4';
	}
}

/**
 * Compiles a typed `MaterialGraph` AST purely to WGSL with per-object `modelMatrix`,
 * `normalMatrix`, GPU instancing, textures, Cook-Torrance GGX PBR, 3x3 PCF shadows,
 * and ACES Filmic tone mapping.
 */
export function compileToWGSL(graph: MaterialGraph): string {
	const uniforms = new Map<string, ShaderDataType>();
	collectUniforms(graph.baseColor, uniforms);
	collectUniforms(graph.metallic, uniforms);
	collectUniforms(graph.roughness, uniforms);

	const hasBaseTex = graph.hasBaseColorTexture === true;
	const hasMRTex = graph.hasMetallicRoughnessTexture === true;
	const alphaMask = graph.alphaMode === 'mask';

	const fields = [...uniforms.entries()].map(([n, t]) => `  ${n}: ${t},`).join('\n');
	const texBindings = [
		hasBaseTex ? '@group(1) @binding(1) var baseColorTex: texture_2d<f32>;\n@group(1) @binding(2) var baseColorSampler: sampler;' : '',
		hasMRTex ? '@group(1) @binding(3) var mrTex: texture_2d<f32>;\n@group(1) @binding(4) var mrSampler: sampler;' : '',
	].filter(Boolean).join('\n');

	const shadowBlock = graph.receiveShadows
		? `  var shadow = 0.0;
  let texelSize = vec2f(1.0 / 1024.0, 1.0 / 1024.0);
  let inBounds = in.shadowPos.x >= 0.0 && in.shadowPos.x <= 1.0 && in.shadowPos.y >= 0.0 && in.shadowPos.y <= 1.0 && in.shadowPos.z >= 0.0 && in.shadowPos.z <= 1.0;
  for (var ox = -1; ox <= 1; ox = ox + 1) {
    for (var oy = -1; oy <= 1; oy = oy + 1) {
      let uvOff = in.shadowPos.xy + vec2f(f32(ox), f32(oy)) * texelSize;
      shadow = shadow + textureSampleCompare(shadowMap, shadowSampler, uvOff, in.shadowPos.z - frame.shadowBias);
    }
  }
  shadow = select(1.0, mix(0.25, 1.0, shadow / 9.0), inBounds);`
		: `  let shadow = 1.0;`;

	return `struct FrameUniforms {
  viewProj: mat4x4f,
  lightViewProj: mat4x4f,
  lightDir: vec3f,
  lightIntensity: f32,
  lightColor: vec3f,
  ambientIntensity: f32,
  cameraPos: vec3f,
  shadowBias: f32,
}
struct ObjectUniforms {
  modelMatrix: mat4x4f,
  normalMatrix: mat4x4f,
}
struct MaterialUniforms {
${fields}
  u_emissive: vec3f,
  u_alphaCutoff: f32,
}
@group(0) @binding(0) var<uniform> frame: FrameUniforms;
${graph.receiveShadows ? '@group(0) @binding(1) var shadowMap: texture_depth_2d;\n@group(0) @binding(2) var shadowSampler: sampler_comparison;' : ''}
@group(1) @binding(0) var<uniform> mat: MaterialUniforms;
${texBindings}
@group(2) @binding(0) var<uniform> obj: ObjectUniforms;

struct VSIn {
  @location(0) pos: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) inst0: vec4f,
  @location(4) inst1: vec4f,
  @location(5) inst2: vec4f,
  @location(6) inst3: vec4f,
}
struct VSOut {
  @builtin(position) clipPos: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) shadowPos: vec3f,
}

@vertex
fn vs_main(in: VSIn) -> VSOut {
  var out: VSOut;
  let instMat = mat4x4f(in.inst0, in.inst1, in.inst2, in.inst3);
  let worldMat = obj.modelMatrix * instMat;
  let worldP = worldMat * vec4f(in.pos, 1.0);
  out.worldPos = worldP.xyz;
  out.normal = normalize((obj.normalMatrix * (instMat * vec4f(in.normal, 0.0))).xyz);
  out.uv = in.uv;
  out.clipPos = frame.viewProj * worldP;
  let lp = frame.lightViewProj * worldP;
  out.shadowPos = vec3f(lp.xy * vec2f(0.5, -0.5) + vec2f(0.5, 0.5), lp.z);
  return out;
}

fn acesToneMap(x: vec3f) -> vec3f {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4f {
  var albedo = ${emitExpr(graph.baseColor, 'wgsl')};
  ${hasBaseTex ? 'albedo = albedo * textureSample(baseColorTex, baseColorSampler, in.uv);' : ''}
  ${alphaMask ? 'if (albedo.a < mat.u_alphaCutoff) { discard; }' : ''}
  var metallic = ${emitExpr(graph.metallic, 'wgsl')};
  var roughness = ${emitExpr(graph.roughness, 'wgsl')};
  ${hasMRTex ? 'let mrSample = textureSample(mrTex, mrSampler, in.uv);\n  roughness = clamp(roughness * mrSample.g, 0.04, 1.0);\n  metallic = clamp(metallic * mrSample.b, 0.0, 1.0);' : ''}
  let N = normalize(in.normal);
  let V = normalize(frame.cameraPos - in.worldPos);
  let L = normalize(-frame.lightDir);
  let H = normalize(V + L);
  let ndl = max(dot(N, L), 0.0);
  let ndv = max(dot(N, V), 0.001);
  let ndh = max(dot(N, H), 0.0);
  let vdh = max(dot(V, H), 0.0);
  let a = roughness * roughness;
  let a2 = max(a * a, 0.0001);
  let denom = ndh * ndh * (a2 - 1.0) + 1.0;
  let D = a2 / (3.14159265 * denom * denom);
  let k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
  let G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
  let F0 = mix(vec3f(0.04, 0.04, 0.04), albedo.rgb, metallic);
  let F = F0 + (vec3f(1.0) - F0) * pow(1.0 - vdh, 5.0);
${shadowBlock}
  let kD = (vec3f(1.0) - F) * (1.0 - metallic);
  let diffuse = kD * albedo.rgb / 3.14159265;
  let spec = (D * G * F) / max(4.0 * ndv * ndl, 0.001);
  let radiance = frame.lightColor * frame.lightIntensity;
  let hdr = albedo.rgb * frame.ambientIntensity + (diffuse + spec) * radiance * ndl * shadow + mat.u_emissive;
  let mapped = acesToneMap(hdr);
  return vec4f(pow(mapped, vec3f(1.0 / 2.2)), albedo.a);
}`;
}

/** Compiles the dedicated depth-only directional shadow pass shader to WGSL. */
export function compileShadowToWGSL(): string {
	return `struct FrameUniforms {
  viewProj: mat4x4f,
  lightViewProj: mat4x4f,
  lightDir: vec3f,
  lightIntensity: f32,
  lightColor: vec3f,
  ambientIntensity: f32,
  cameraPos: vec3f,
  shadowBias: f32,
}
struct ObjectUniforms {
  modelMatrix: mat4x4f,
  normalMatrix: mat4x4f,
}
@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(2) @binding(0) var<uniform> obj: ObjectUniforms;

struct VSIn {
  @location(0) pos: vec3f,
  @location(3) inst0: vec4f,
  @location(4) inst1: vec4f,
  @location(5) inst2: vec4f,
  @location(6) inst3: vec4f,
}

@vertex
fn vs_shadow(in: VSIn) -> @builtin(position) vec4f {
  let instMat = mat4x4f(in.inst0, in.inst1, in.inst2, in.inst3);
  return frame.lightViewProj * (obj.modelMatrix * (instMat * vec4f(in.pos, 1.0)));
}`;
}

/** Compiles the exact same typed `MaterialGraph` AST to GLSL 300 es. */
export function compileToGLSL300(graph: MaterialGraph): { vertex: string; fragment: string } {
	const uniforms = new Map<string, ShaderDataType>();
	collectUniforms(graph.baseColor, uniforms);
	collectUniforms(graph.metallic, uniforms);
	collectUniforms(graph.roughness, uniforms);

	const hasBaseTex = graph.hasBaseColorTexture === true;
	const hasMRTex = graph.hasMetallicRoughnessTexture === true;
	const alphaMask = graph.alphaMode === 'mask';

	const uniformDecls = [...uniforms.entries()].map(([n, t]) => `uniform ${glslType(t)} ${n};`).join('\n');
	const vertex = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec4 a_inst0;
layout(location = 4) in vec4 a_inst1;
layout(location = 5) in vec4 a_inst2;
layout(location = 6) in vec4 a_inst3;
uniform mat4 u_viewProj;
uniform mat4 u_lightViewProj;
uniform mat4 u_modelMatrix;
uniform mat4 u_normalMatrix;
out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;
out vec3 v_shadowPos;
void main() {
  mat4 instMat = mat4(a_inst0, a_inst1, a_inst2, a_inst3);
  vec4 worldP = u_modelMatrix * (instMat * vec4(a_pos, 1.0));
  v_worldPos = worldP.xyz;
  v_normal = normalize((u_normalMatrix * (instMat * vec4(a_normal, 0.0))).xyz);
  v_uv = a_uv;
  gl_Position = u_viewProj * worldP;
  vec4 lp = u_lightViewProj * worldP;
  v_shadowPos = vec3(lp.xy * 0.5 + 0.5, lp.z * 0.5 + 0.5);
}`;

	const shadowBlock = graph.receiveShadows
		? `  float shadow = 0.0;
  vec2 texelSize = vec2(1.0 / 1024.0);
  bool inBounds = v_shadowPos.x >= 0.0 && v_shadowPos.x <= 1.0 && v_shadowPos.y >= 0.0 && v_shadowPos.y <= 1.0 && v_shadowPos.z >= 0.0 && v_shadowPos.z <= 1.0;
  for (int ox = -1; ox <= 1; ox++) {
    for (int oy = -1; oy <= 1; oy++) {
      shadow += texture(u_shadowMap, vec3(v_shadowPos.xy + vec2(float(ox), float(oy)) * texelSize, v_shadowPos.z - u_shadowBias));
    }
  }
  shadow = inBounds ? mix(0.25, 1.0, shadow / 9.0) : 1.0;`
		: `  float shadow = 1.0;`;

	const fragment = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;
in vec3 v_shadowPos;
uniform vec3 u_lightDir;
uniform float u_lightIntensity;
uniform vec3 u_lightColor;
uniform float u_ambientIntensity;
uniform vec3 u_cameraPos;
uniform float u_shadowBias;
${uniformDecls}
uniform vec3 u_emissive;
uniform float u_alphaCutoff;
${graph.receiveShadows ? 'uniform sampler2DShadow u_shadowMap;' : ''}
${hasBaseTex ? 'uniform sampler2D u_baseColorTex;' : ''}
${hasMRTex ? 'uniform sampler2D u_mrTex;' : ''}
out vec4 fragColor;
vec3 acesToneMap(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  vec4 albedo = ${emitExpr(graph.baseColor, 'glsl')};
  ${hasBaseTex ? 'albedo *= texture(u_baseColorTex, v_uv);' : ''}
  ${alphaMask ? 'if (albedo.a < u_alphaCutoff) discard;' : ''}
  float metallic = ${emitExpr(graph.metallic, 'glsl')};
  float roughness = ${emitExpr(graph.roughness, 'glsl')};
  ${hasMRTex ? 'vec4 mrSample = texture(u_mrTex, v_uv);\n  roughness = clamp(roughness * mrSample.g, 0.04, 1.0);\n  metallic = clamp(metallic * mrSample.b, 0.0, 1.0);' : ''}
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPos - v_worldPos);
  vec3 L = normalize(-u_lightDir);
  vec3 H = normalize(V + L);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 0.001);
  float ndh = max(dot(N, H), 0.0);
  float vdh = max(dot(V, H), 0.0);
  float a = roughness * roughness;
  float a2 = max(a * a, 0.0001);
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159265 * denom * denom);
  float k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
  float G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
  vec3 F0 = mix(vec3(0.04), albedo.rgb, metallic);
  vec3 F = F0 + (vec3(1.0) - F0) * pow(1.0 - vdh, 5.0);
${shadowBlock}
  vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);
  vec3 diffuse = kD * albedo.rgb / 3.14159265;
  vec3 spec = (D * G * F) / max(4.0 * ndv * ndl, 0.001);
  vec3 hdr = albedo.rgb * u_ambientIntensity + (diffuse + spec) * (u_lightColor * u_lightIntensity) * ndl * shadow + u_emissive;
  fragColor = vec4(pow(acesToneMap(hdr), vec3(1.0 / 2.2)), albedo.a);
}`;

	return { vertex, fragment };
}

/** Compiles the dedicated depth-only directional shadow pass shader to GLSL 300 es. */
export function compileShadowToGLSL300(): { vertex: string; fragment: string } {
	return {
		vertex: `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 3) in vec4 a_inst0;
layout(location = 4) in vec4 a_inst1;
layout(location = 5) in vec4 a_inst2;
layout(location = 6) in vec4 a_inst3;
uniform mat4 u_lightViewProj;
uniform mat4 u_modelMatrix;
void main() {
  mat4 instMat = mat4(a_inst0, a_inst1, a_inst2, a_inst3);
  gl_Position = u_lightViewProj * (u_modelMatrix * (instMat * vec4(a_pos, 1.0)));
}`,
		fragment: `#version 300 es
precision highp float;
void main() {}`,
	};
}
