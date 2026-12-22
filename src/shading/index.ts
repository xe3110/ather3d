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
}

export interface StandardPBROptions {
	readonly label?: string;
	readonly baseColor?: readonly [number, number, number, number];
	readonly metallic?: number;
	readonly roughness?: number;
	readonly receiveShadows?: boolean;
}

export function createStandardPBRMaterial(options: StandardPBROptions = {}): MaterialGraph {
	return {
		label: options.label ?? 'StandardPBR',
		baseColor: uniform('u_baseColor', 'vec4f', options.baseColor ?? [1, 1, 1, 1]),
		metallic: clamp(uniform('u_metallic', 'f32', [options.metallic ?? 0.2]), 0, 1),
		roughness: clamp(uniform('u_roughness', 'f32', [options.roughness ?? 0.45]), 0.04, 1),
		receiveShadows: options.receiveShadows ?? true,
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

/** Compiles a typed `MaterialGraph` AST purely to WGSL (no string patching). */
export function compileToWGSL(graph: MaterialGraph): string {
	const uniforms = new Map<string, ShaderDataType>();
	collectUniforms(graph.baseColor, uniforms);
	collectUniforms(graph.metallic, uniforms);
	collectUniforms(graph.roughness, uniforms);

	const fields = [...uniforms.entries()].map(([n, t]) => `  ${n}: ${t},`).join('\n');
	const shadowBlock = graph.receiveShadows
		? `  let ndl = max(dot(N, L), 0.0);\n  let shadow = select(1.0, 0.35, in.shadowPos.z > textureSampleCompare(shadowMap, shadowSampler, in.shadowPos.xy, in.shadowPos.z - 0.002));`
		: `  let ndl = max(dot(N, L), 0.0);\n  let shadow = 1.0;`;

	return `struct FrameUniforms {
  viewProj: mat4x4f,
  lightViewProj: mat4x4f,
  lightDir: vec3f,
  _pad: f32,
  cameraPos: vec3f,
  _pad2: f32,
}
struct MaterialUniforms {
${fields}
}
@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<uniform> mat: MaterialUniforms;
${graph.receiveShadows ? '@group(0) @binding(1) var shadowMap: texture_depth_2d;\n@group(0) @binding(2) var shadowSampler: sampler_comparison;' : ''}

struct VSIn { @location(0) pos: vec3f, @location(1) normal: vec3f }
struct VSOut {
  @builtin(position) clipPos: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) normal: vec3f,
  @location(2) shadowPos: vec3f,
}

@vertex
fn vs_main(in: VSIn) -> VSOut {
  var out: VSOut;
  out.worldPos = in.pos;
  out.normal = in.normal;
  out.clipPos = frame.viewProj * vec4f(in.pos, 1.0);
  let lp = frame.lightViewProj * vec4f(in.pos, 1.0);
  out.shadowPos = vec3f(lp.xy * vec2f(0.5, -0.5) + vec2f(0.5, 0.5), lp.z);
  return out;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4f {
  let albedo = ${emitExpr(graph.baseColor, 'wgsl')};
  let metallic = ${emitExpr(graph.metallic, 'wgsl')};
  let roughness = ${emitExpr(graph.roughness, 'wgsl')};
  let N = normalize(in.normal);
  let V = normalize(frame.cameraPos - in.worldPos);
  let L = normalize(-frame.lightDir);
  let H = normalize(V + L);
  let a2 = max(roughness * roughness * roughness * roughness, 0.0001);
  let ndh = max(dot(N, H), 0.0);
  let denom = (ndh * ndh * (a2 - 1.0) + 1.0);
  let D = a2 / (3.14159265 * denom * denom);
${shadowBlock}
  let F0 = mix(vec3f(0.04, 0.04, 0.04), albedo.rgb, metallic);
  let diffuse = albedo.rgb * (1.0 - metallic) / 3.14159265;
  let spec = F0 * D * 0.25;
  let color = albedo.rgb * 0.12 + (diffuse + spec) * ndl * shadow;
  return vec4f(color, albedo.a);
}`;
}

/** Compiles the exact same typed `MaterialGraph` AST to GLSL 300 es. */
export function compileToGLSL300(graph: MaterialGraph): { vertex: string; fragment: string } {
	const uniforms = new Map<string, ShaderDataType>();
	collectUniforms(graph.baseColor, uniforms);
	collectUniforms(graph.metallic, uniforms);
	collectUniforms(graph.roughness, uniforms);

	const uniformDecls = [...uniforms.entries()].map(([n, t]) => `uniform ${glslType(t)} ${n};`).join('\n');
	const vertex = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
uniform mat4 u_viewProj;
uniform mat4 u_lightViewProj;
out vec3 v_worldPos;
out vec3 v_normal;
out vec3 v_shadowPos;
void main() {
  v_worldPos = a_pos;
  v_normal = a_normal;
  gl_Position = u_viewProj * vec4(a_pos, 1.0);
  vec4 lp = u_lightViewProj * vec4(a_pos, 1.0);
  v_shadowPos = vec3(lp.xy * 0.5 + 0.5, lp.z * 0.5 + 0.5);
}`;

	const fragment = `#version 300 es
precision highp float;
in vec3 v_worldPos;
in vec3 v_normal;
in vec3 v_shadowPos;
uniform vec3 u_lightDir;
uniform vec3 u_cameraPos;
${uniformDecls}
${graph.receiveShadows ? 'uniform sampler2DShadow u_shadowMap;' : ''}
out vec4 fragColor;
void main() {
  vec4 albedo = ${emitExpr(graph.baseColor, 'glsl')};
  float metallic = ${emitExpr(graph.metallic, 'glsl')};
  float roughness = ${emitExpr(graph.roughness, 'glsl')};
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPos - v_worldPos);
  vec3 L = normalize(-u_lightDir);
  vec3 H = normalize(V + L);
  float a2 = max(roughness * roughness * roughness * roughness, 0.0001);
  float ndh = max(dot(N, H), 0.0);
  float denom = (ndh * ndh * (a2 - 1.0) + 1.0);
  float D = a2 / (3.14159265 * denom * denom);
  float ndl = max(dot(N, L), 0.0);
  float shadow = ${graph.receiveShadows ? 'texture(u_shadowMap, vec3(v_shadowPos.xy, v_shadowPos.z - 0.002))' : '1.0'};
  vec3 F0 = mix(vec3(0.04), albedo.rgb, metallic);
  vec3 diffuse = albedo.rgb * (1.0 - metallic) / 3.14159265;
  vec3 spec = F0 * D * 0.25;
  vec3 color = albedo.rgb * 0.12 + (diffuse + spec) * ndl * shadow;
  fragColor = vec4(color, albedo.a);
}`;

	return { vertex, fragment };
}
